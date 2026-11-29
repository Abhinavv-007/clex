import {
  decodeBase64,
  decodeEntry,
  encodeHex,
  jcsBytes,
  verifyCheckpoint,
  verifyReceipt,
  type Receipt,
} from '@driped/proof'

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
}

export interface ChainVerification {
  status: VerificationStatus
  steps: VerificationStep[]
}

const EXPECTED_ORIGIN = 'clex.in/chain'

async function sha256Hex(bytes: BufferSource): Promise<string> {
  const digest = await crypto.subtle.digest('SHA-256', bytes)
  return encodeHex(new Uint8Array(digest))
}

function step(id: string, label: string, status: VerificationStatus, message: string): VerificationStep {
  return { id, label, status, message }
}

export async function verifyChainProof(
  proof: ChainProofData,
  logKey: string,
  witnessKeys: readonly string[],
): Promise<ChainVerification> {
  const steps: VerificationStep[] = []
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

  const status: VerificationStatus = steps.some((item) => item.status === 'fail')
    ? 'fail'
    : steps.some((item) => item.status === 'pending') ? 'pending' : 'pass'
  return { status, steps }
}
