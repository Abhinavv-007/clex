import {
  decodeBase64,
  decodeEntry,
  encodeBase64,
  encodeHex,
  entryBundlePath,
  inclusionProofFromTiles,
  parseEntryBundle,
  rootFromTiles,
  jcsBytes,
  verifyCheckpoint,
  verifyReceipt,
  type Receipt,
} from '@driped/proof'

import type { ChainFile } from './client'

export type VerificationStatus = 'pass' | 'fail' | 'pending' | 'not_applicable'

export interface VerificationStep {
  id: string
  label: string
  status: VerificationStatus
  message: string
}

export interface ChainProofData {
  ledger_index: number
  previous_hash: string
  record_hash: string
  data: string
  receipt: Receipt
  files_json: string
  sender_chain_id: string
  route: string
}

export interface ChainProofContext {
  sessionId: string
  senderChainId: string
  route: string
  displayedFiles: readonly ChainFile[]
}

export interface ChainVerification {
  status: VerificationStatus
  steps: VerificationStep[]
  anchoredFiles: ChainFile[] | null
}

export function filesForExplorer(sessionFiles: ChainFile[], verification: ChainVerification): ChainFile[] {
  return verification.status === 'fail'
    ? sessionFiles
    : verification.anchoredFiles ?? sessionFiles
}

const EXPECTED_ORIGIN = 'proof.driped.in/app/clex-chain'
const PUBLIC_LOG_BASE = `https://${EXPECTED_ORIGIN}`

class PublicLogUnavailable extends Error {}

async function fetchPublicResource(path: string, fetcher: typeof fetch): Promise<Response> {
  let response: Response
  try {
    response = await fetcher(`${PUBLIC_LOG_BASE}/${path}`, {
      cache: 'no-store',
      credentials: 'omit',
    })
  } catch {
    throw new PublicLogUnavailable()
  }
  if (!response.ok) {
    if (response.status >= 500) throw new PublicLogUnavailable()
    throw new Error(`Public log resource returned ${response.status}.`)
  }
  return response
}

async function verifyPublicLog(
  receipt: Receipt,
  logKey: string,
  fetcher: typeof fetch,
): Promise<VerificationStep> {
  if (!logKey) {
    return step('public-log', 'Public log', 'pending', 'Waiting for the pinned log key.')
  }

  try {
    const checkpointResponse = await fetchPublicResource('checkpoint', fetcher)
    const checkpointText = await checkpointResponse.text()
    const verifiedCheckpoint = verifyCheckpoint(checkpointText, [logKey])
    const checkpoint = verifiedCheckpoint.checkpoint
    if (checkpoint.origin !== EXPECTED_ORIGIN) throw new Error('Public checkpoint origin does not match.')
    if (!Number.isSafeInteger(receipt.index) || receipt.index < 0 || BigInt(receipt.index) >= checkpoint.size) {
      throw new Error('Receipt index is outside the public checkpoint.')
    }

    const index = BigInt(receipt.index)
    const bundleIndex = index / 256n
    const bundleStart = bundleIndex * 256n
    const bundleWidth = Number(
      checkpoint.size - bundleStart < 256n ? checkpoint.size - bundleStart : 256n,
    )
    const bundlePath = entryBundlePath(bundleIndex, bundleWidth < 256 ? bundleWidth : undefined)
    const bundleResponse = await fetchPublicResource(bundlePath, fetcher)
    const bundle = parseEntryBundle(
      new Uint8Array(await bundleResponse.arrayBuffer()),
      bundleWidth,
    )
    const entry = bundle[Number(index % 256n)]
    if (!entry || encodeHex(entry) !== encodeHex(decodeBase64(receipt.entry))) {
      throw new Error('Public entry bundle does not match the receipt.')
    }

    const tileCache = new Map<string, Promise<Uint8Array>>()
    const tileReader = {
      readTiles(paths: readonly string[]) {
        return Promise.all(paths.map((path) => {
          const cached = tileCache.get(path)
          if (cached) return cached
          const pending = fetchPublicResource(path, fetcher).then(async (response) =>
            new Uint8Array(await response.arrayBuffer()),
          )
          tileCache.set(path, pending)
          return pending
        }))
      },
    }
    const root = await rootFromTiles(checkpoint.size, tileReader)
    if (encodeHex(root) !== encodeHex(checkpoint.root)) {
      throw new Error('Public tiles do not match the signed checkpoint.')
    }
    const proof = await inclusionProofFromTiles(index, checkpoint.size, tileReader)
    const currentReceipt = {
      ...receipt,
      origin: EXPECTED_ORIGIN,
      entry: encodeBase64(entry),
      checkpoint: checkpointText,
      proof: proof.map(encodeBase64),
    }
    const inclusion = verifyReceipt(currentReceipt, [logKey], {
      expectedOrigin: EXPECTED_ORIGIN,
      expectedCommitment: decodeEntry(entry).c,
    })
    if (!inclusion.ok) throw new Error(inclusion.reason)

    return step('public-log', 'Public log', 'pass', 'Current checkpoint and tiles match the receipt.')
  } catch (error) {
    if (error instanceof PublicLogUnavailable) {
      return step('public-log', 'Public log', 'pending', 'The public log is temporarily unavailable.')
    }
    return step(
      'public-log',
      'Public log',
      'fail',
      error instanceof Error ? error.message : 'Public log verification failed.',
    )
  }
}

async function sha256Hex(bytes: BufferSource): Promise<string> {
  const digest = await crypto.subtle.digest('SHA-256', bytes)
  return encodeHex(new Uint8Array(digest))
}

function step(id: string, label: string, status: VerificationStatus, message: string): VerificationStep {
  return { id, label, status, message }
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value)
}

function isChainFile(value: unknown): value is ChainFile {
  if (!isRecord(value)) return false
  return typeof value.category === 'string' &&
    typeof value.type === 'string' &&
    typeof value.size === 'number' &&
    Number.isFinite(value.size) &&
    value.size >= 0 &&
    (value.hash === null || typeof value.hash === 'string')
}

function parseFilesJson(filesJson: string): ChainFile[] | null {
  try {
    const files: unknown = JSON.parse(filesJson)
    return Array.isArray(files) && files.every(isChainFile) ? files : null
  } catch {
    return null
  }
}

function sameFiles(left: readonly ChainFile[], right: readonly ChainFile[]): boolean {
  try {
    return encodeHex(jcsBytes(left)) === encodeHex(jcsBytes(right))
  } catch {
    return false
  }
}

async function verifyTransferDetails(
  proof: ChainProofData,
  context: ChainProofContext,
): Promise<{ step: VerificationStep; anchoredFiles: ChainFile[] | null }> {
  let data: Record<string, unknown> | null = null
  try {
    const parsed: unknown = JSON.parse(proof.data)
    if (isRecord(parsed)) data = parsed
  } catch {
    // Invalid ledger data is reported by this step.
  }

  const files = parseFilesJson(proof.files_json)
  const filesHashMatches = Boolean(
    data &&
    files &&
    typeof data.files_hash === 'string' &&
    await sha256Hex(new TextEncoder().encode(proof.files_json)) === data.files_hash,
  )
  const sessionMatches = data?.session_id === context.sessionId
  const senderMatches = data?.sender_chain_id === proof.sender_chain_id &&
    proof.sender_chain_id === context.senderChainId
  const routeMatches = data?.route === proof.route && proof.route === context.route
  const displayedFilesMatch = files !== null && sameFiles(files, context.displayedFiles)

  let message = 'Transfer details match the anchored record.'
  if (!data) message = 'Ledger transfer details are invalid.'
  else if (!files) message = 'Anchored file metadata is invalid.'
  else if (!filesHashMatches) message = 'File metadata hash does not match the anchored record.'
  else if (!sessionMatches) message = 'Session ID does not match the requested transfer.'
  else if (!senderMatches || !routeMatches) message = 'Displayed transfer details do not match the anchored record.'
  else if (!displayedFilesMatch) message = 'Displayed metadata does not match the anchored record'

  const validIdentity = filesHashMatches && sessionMatches && senderMatches && routeMatches
  return {
    step: step(
      'transfer-details',
      'Transfer details',
      validIdentity && displayedFilesMatch ? 'pass' : 'fail',
      message,
    ),
    anchoredFiles: validIdentity ? files : null,
  }
}

export async function verifyChainProof(
  proof: ChainProofData,
  logKey: string,
  witnessKeys: readonly string[],
  context: ChainProofContext,
  fetcher: typeof fetch = fetch,
): Promise<ChainVerification> {
  const steps: VerificationStep[] = []
  const transferDetails = await verifyTransferDetails(proof, context)
  steps.push(transferDetails.step)

  const expectedRecordHash = await sha256Hex(
    new TextEncoder().encode(`${proof.ledger_index}:${proof.previous_hash}:${proof.data}`),
  )
  steps.push(step(
    'record',
    'Ledger record hash',
    expectedRecordHash === proof.record_hash ? 'pass' : 'fail',
    expectedRecordHash === proof.record_hash ? 'Record hash matches the ledger data.' : 'Record hash does not match.',
  ))

  let entry: ReturnType<typeof decodeEntry> | null = null
  try {
    entry = decodeEntry(decodeBase64(proof.receipt.entry))
    const commitmentBytes = new Uint8Array(jcsBytes({
      ledger_index: proof.ledger_index,
      previous_hash: proof.previous_hash,
      record_hash: proof.record_hash,
      data: proof.data,
    }))
    const expectedCommitment = await sha256Hex(commitmentBytes.buffer)
    const matches = expectedCommitment === entry.c
    steps.push(step('commitment', 'Receipt commitment', matches ? 'pass' : 'fail',
      matches ? 'Commitment matches the receipt entry.' : 'Commitment does not match the receipt entry.'))
  } catch {
    steps.push(step('commitment', 'Receipt commitment', 'fail', 'Receipt entry is invalid.'))
  }

  const originMatches = proof.receipt.origin === EXPECTED_ORIGIN
  steps.push(step('origin', 'Log origin', originMatches ? 'pass' : 'fail',
    originMatches ? `Origin is ${EXPECTED_ORIGIN}.` : 'Receipt belongs to a different origin.'))

  if (!logKey) {
    steps.push(step('signature', 'Log signature', 'pending', 'Verification keys not configured.'))
    steps.push(step('inclusion', 'Log inclusion', 'pending', 'Waiting for the pinned log key.'))
    steps.push(step('cosignatures', 'Witness cosignatures', 'pending', 'Verification keys not configured.'))
  } else {
    let signatureValid = false
    try {
      verifyCheckpoint(proof.receipt.checkpoint, [logKey], [])
      signatureValid = true
      steps.push(step('signature', 'Log signature', 'pass', 'Checkpoint signature is valid.'))
    } catch (error) {
      steps.push(step('signature', 'Log signature', 'fail',
        error instanceof Error ? error.message : 'Checkpoint signature is invalid.'))
    }

    if (!signatureValid || !entry) {
      steps.push(step('inclusion', 'Log inclusion', 'pending', 'Not evaluated without a valid signed entry.'))
    } else {
      const inclusion = verifyReceipt(proof.receipt, [logKey], {
        expectedOrigin: EXPECTED_ORIGIN,
        expectedCommitment: entry.c,
      })
      steps.push(step('inclusion', 'Log inclusion', inclusion.ok ? 'pass' : 'fail',
        inclusion.ok ? 'Receipt inclusion proof is valid.' : inclusion.reason))
    }

    if (!signatureValid || witnessKeys.length !== 3) {
      steps.push(step('cosignatures', 'Witness cosignatures', 'pending',
        !signatureValid ? 'Not evaluated without a valid signature.' : 'Configure all 3 pinned witness keys.'))
    } else {
      try {
        const checkpoint = verifyCheckpoint(proof.receipt.checkpoint, [logKey], witnessKeys)
        const enough = checkpoint.cosigners.length >= 2
        steps.push(step('cosignatures', 'Witness cosignatures', enough ? 'pass' : 'pending',
          enough ? 'At least 2 of 3 pinned witnesses verified.' : `${checkpoint.cosigners.length} of 3 pinned witnesses verified; 2 required.`))
      } catch (error) {
        steps.push(step('cosignatures', 'Witness cosignatures', 'fail',
          error instanceof Error ? error.message : 'Witness verification failed.'))
      }
    }
  }

  steps.push(await verifyPublicLog(proof.receipt, logKey, fetcher))

  const status: VerificationStatus = steps.some((item) => item.status === 'fail')
    ? 'fail'
    : steps.some((item) => item.status === 'pending') ? 'pending' : 'pass'
  const recordPassed = steps.find((item) => item.id === 'record')?.status === 'pass'
  const commitmentPassed = steps.find((item) => item.id === 'commitment')?.status === 'pass'
  const anchoredFiles = transferDetails.step.status === 'pass' && recordPassed && commitmentPassed
    ? transferDetails.anchoredFiles
    : null
  return { status, steps, anchoredFiles }
}
