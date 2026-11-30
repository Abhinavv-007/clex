import { decodeEntry, encodeEntry, encodeHex, jcsBytes, type Receipt } from '@driped/proof'

import type { Env } from './types'

export const CHAIN_ORIGIN = 'proof.driped.in/app/clex-chain'
const MAX_ANCHOR_ATTEMPTS = 10

export interface AnchorRow {
  id: string
  ledger_index: number
  previous_hash: string
  record_hash: string
  ledger_data: string | null
  started_at: number
  proof_index: number | null
  anchor_attempts: number
}

export interface ProofCoreClient {
  append(origin: string, entries: Uint8Array[]): Promise<Receipt[]>
}

export function isProofConfigured(env: Env): env is Env & { PROOF: ProofCoreClient; PROOF_ORIGIN: string } {
  return Boolean(env.PROOF && env.PROOF_ORIGIN)
}

export async function transferEntry(row: AnchorRow): Promise<Uint8Array> {
  if (row.ledger_data === null) throw new Error('Legacy ledger rows cannot be anchored')
  const commitment = await crypto.subtle.digest(
    'SHA-256',
    jcsBytes({
      ledger_index: row.ledger_index,
      previous_hash: row.previous_hash,
      record_hash: row.record_hash,
      data: row.ledger_data,
    }),
  )
  const entry = encodeEntry({
    v: 1,
    kind: 'clex.transfer',
    t: Math.floor(row.started_at / 1000),
    c: encodeHex(new Uint8Array(commitment)),
  })
  decodeEntry(entry)
  return entry
}

function stringifyReceipt(receipt: Receipt): string {
  return JSON.stringify(receipt, (_key, value: unknown) =>
    typeof value === 'bigint' ? value.toString() : value,
  )
}

export async function anchorRow(env: Env, row: AnchorRow): Promise<void> {
  if (
    !isProofConfigured(env) ||
    row.ledger_data === null ||
    row.proof_index !== null ||
    row.anchor_attempts >= MAX_ANCHOR_ATTEMPTS
  ) return

  try {
    const entry = await transferEntry(row)
    const [receipt] = await env.PROOF.append(env.PROOF_ORIGIN, [entry])
    if (!receipt) throw new Error('Proof Core returned no receipt')
    await env.DB.prepare(`
      UPDATE transfer_sessions
      SET proof_index = ?, proof_receipt = ?, anchored_at = ?, anchor_attempts = anchor_attempts + 1
      WHERE id = ? AND proof_index IS NULL
    `).bind(receipt.index, stringifyReceipt(receipt), Date.now(), row.id).run()
  } catch {
    await env.DB.prepare(`
      UPDATE transfer_sessions
      SET anchor_attempts = anchor_attempts + 1
      WHERE id = ? AND proof_index IS NULL
    `).bind(row.id).run()
  }
}

export async function retryPendingAnchors(env: Env): Promise<void> {
  if (!isProofConfigured(env)) return
  const rows = await env.DB.prepare(`
    SELECT id, ledger_index, previous_hash, record_hash, ledger_data, started_at, proof_index, anchor_attempts
    FROM transfer_sessions
    WHERE ledger_data IS NOT NULL AND proof_index IS NULL AND anchor_attempts < ?
    ORDER BY started_at ASC, id ASC
    LIMIT 100
  `).bind(MAX_ANCHOR_ATTEMPTS).all<AnchorRow>()
  for (const row of rows.results ?? []) await anchorRow(env, row)
}

export const MAX_ANCHOR_ATTEMPTS_FOR_TEST = MAX_ANCHOR_ATTEMPTS
