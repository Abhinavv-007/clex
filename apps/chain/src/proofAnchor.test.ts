import { createHash } from 'node:crypto'

import { decodeEntry, jcs, type Receipt } from '@driped/proof'
import { describe, expect, it, vi } from 'vitest'

import { anchorRow, isProofConfigured, retryPendingAnchors, transferEntry, type AnchorRow } from './proofAnchor'
import worker, { ChainEntrypoint } from './index'
import type { Env } from './types'

const fixture: AnchorRow = {
  id: 'session-1',
  ledger_index: 12,
  previous_hash: 'a'.repeat(64),
  record_hash: 'b'.repeat(64),
  ledger_data: '{"route":"local","session_id":"id"}',
  started_at: 1_700_000_000_123,
  proof_index: null,
  anchor_attempts: 0,
}

function d1(first: unknown = null, rows: AnchorRow[] = []) {
  const runs: unknown[][] = []
  return {
    runs,
    prepare: vi.fn((sql: string) => {
      let values: unknown[] = []
      return {
        bind(...args: unknown[]) { values = args; return this },
        first: vi.fn(async () => first),
        all: vi.fn(async () => ({ results: rows })),
        run: vi.fn(async () => { runs.push([sql, ...values]); return { success: true } }),
      }
    }),
  }
}

function receipt(index = 4): Receipt {
  return {
    v: 1,
    origin: 'proof.abhnv.in/app/clex-chain',
    index,
    entry: 'AA==',
    checkpoint: 'note',
    proof: [],
  }
}

function env(overrides: Partial<Env> = {}): Env {
  return {
    DB: d1() as unknown as D1Database,
    LEDGER: {} as DurableObjectNamespace,
    ALLOWED_ORIGIN: '*',
    ...overrides,
  }
}

describe('Proof Core anchoring', () => {
  it('commits to the exact ledger coordinates and data using JCS', async () => {
    const entry = decodeEntry(await transferEntry(fixture))
    const expected = createHash('sha256').update(jcs({
      ledger_index: fixture.ledger_index,
      previous_hash: fixture.previous_hash,
      record_hash: fixture.record_hash,
      data: fixture.ledger_data,
    })).digest('hex')
    expect(entry).toEqual({ v: 1, kind: 'clex.transfer', t: 1_700_000_000, c: expected })
  })

  it('stores the receipt after a successful append', async () => {
    const db = d1()
    const append = vi.fn(async (_origin: string, _entries: Uint8Array[]) => [receipt()])
    await anchorRow(env({ DB: db as unknown as D1Database, PROOF: { append }, PROOF_ORIGIN: 'proof.abhnv.in/app/clex-chain' }), fixture)
    expect(append).toHaveBeenCalledOnce()
    expect(append.mock.calls[0][0]).toBe('proof.abhnv.in/app/clex-chain')
    expect(db.runs[0][1]).toBe(4)
    expect(db.runs[0][2]).toContain('"index":4')
    expect(db.runs[0][3]).toEqual(expect.any(Number))
  })

  it('counts failed attempts and retries oldest pending rows', async () => {
    const db = d1(null, [fixture])
    const append = vi.fn(async (_origin: string, _entries: Uint8Array[]) => [receipt()])
      .mockRejectedValueOnce(new Error('unavailable'))
      .mockResolvedValueOnce([receipt(5)])
    const workerEnv = env({ DB: db as unknown as D1Database, PROOF: { append }, PROOF_ORIGIN: 'proof.abhnv.in/app/clex-chain' })
    await retryPendingAnchors(workerEnv)
    await retryPendingAnchors(workerEnv)
    expect(append).toHaveBeenCalledTimes(2)
    expect(db.runs[0][0]).toContain('anchor_attempts = anchor_attempts + 1')
    expect(db.runs[1][0]).toContain('proof_index = ?')
  })

  it('runs pending anchor retries through the Chain service entrypoint', async () => {
    const db = d1(null, [fixture])
    const append = vi.fn(async (_origin: string, _entries: Uint8Array[]) => [receipt()])
    const workerEnv = env({
      DB: db as unknown as D1Database,
      PROOF: { append },
      PROOF_ORIGIN: 'proof.abhnv.in/app/clex-chain',
    })
    const entrypoint = new ChainEntrypoint({} as never, workerEnv)

    await entrypoint.runScheduled()

    expect(append).toHaveBeenCalledOnce()
    expect(db.runs[0][0]).toContain('proof_index = ?')
  })

  it('stops retrying a row after ten attempts', async () => {
    const append = vi.fn(async (_origin: string, _entries: Uint8Array[]) => [receipt()])
    await anchorRow(env({ PROOF: { append }, PROOF_ORIGIN: 'proof.abhnv.in/app/clex-chain' }), {
      ...fixture, anchor_attempts: 10,
    })
    expect(append).not.toHaveBeenCalled()
  })

  it('skips anchoring when the service is unconfigured', async () => {
    const append = vi.fn(async (_origin: string, _entries: Uint8Array[]) => [receipt()])
    expect(isProofConfigured(env())).toBe(false)
    await anchorRow(env({ PROOF: { append } }), fixture)
    expect(append).not.toHaveBeenCalled()
  })

  it('leaves legacy ledger rows unanchored without inventing ledger data', async () => {
    const append = vi.fn(async (_origin: string, _entries: Uint8Array[]) => [receipt()])
    await anchorRow(env({ PROOF: { append }, PROOF_ORIGIN: 'proof.abhnv.in/app/clex-chain' }), {
      ...fixture,
      ledger_data: null,
    })
    expect(append).not.toHaveBeenCalled()
  })

  it('returns only anchored proof fields with no-store caching', async () => {
    const files_json = '[{"category":"document","type":"application/pdf","size":42,"hash":null}]'
    const row = {
      ...fixture,
      proof_index: 4,
      proof_receipt: JSON.stringify(receipt()),
      files_json,
      sender_chain_id: 'sender-1',
      route: 'local',
    }
    const response = await worker.fetch(
      new Request('https://clex.in/chain/proof/session-1', { headers: { Origin: 'https://clex.in' } }),
      env({ DB: d1(row) as unknown as D1Database }),
      { waitUntil() {} } as unknown as ExecutionContext,
    )
    expect(response.status).toBe(200)
    expect(response.headers.get('cache-control')).toBe('no-store')
    const body = await response.json() as Record<string, unknown>
    expect(Object.keys(body).sort()).toEqual([
      'data', 'files_json', 'ledger_index', 'previous_hash', 'receipt', 'record_hash', 'route', 'sender_chain_id',
    ])
    expect(body).toMatchObject({ files_json, sender_chain_id: 'sender-1', route: 'local' })
  })

  it('returns 404 for a legacy row without a stored ledger payload', async () => {
    const response = await worker.fetch(
      new Request('https://clex.in/chain/proof/legacy-session'),
      env({ DB: d1({
        ...fixture,
        ledger_data: null,
        proof_index: null,
        proof_receipt: null,
      }) as unknown as D1Database }),
      { waitUntil() {} } as unknown as ExecutionContext,
    )
    expect(response.status).toBe(404)
    expect(response.headers.get('cache-control')).toBe('no-store')
  })

  it('reports an unconfigured Proof Core in public health', async () => {
    const response = await worker.fetch(
      new Request('https://clex.in/chain/health'),
      env(),
      { waitUntil() {} } as unknown as ExecutionContext,
    )
    expect((await response.json() as { proof: string }).proof).toBe('unconfigured')
  })
})
