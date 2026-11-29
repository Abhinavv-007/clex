import {
  cosignCheckpoint,
  encodeBase64,
  encodeEntry,
  formatCheckpoint,
  jcs,
  leafHash,
  signNote,
  verifierKeyForCosignerSeed,
  verifierKeyForSeed,
} from '@driped/proof'
import { createHash } from 'node:crypto'
import { describe, expect, it } from 'vitest'

import { verifyChainProof } from './proofVerifier'

function signedProof() {
  const ledgerData = '{"route":"local","session_id":"demo"}'
  const previousHash = '0'.repeat(64)
  const recordHash = createHash('sha256').update(`2:${previousHash}:${ledgerData}`).digest('hex')
  const coordinates = {
    ledger_index: 2,
    previous_hash: previousHash,
    record_hash: recordHash,
    data: ledgerData,
  }
  const commitment = createHash('sha256').update(jcs(coordinates)).digest('hex')
  const entryBytes = encodeEntry({ v: 1, kind: 'clex.transfer', t: 1_700_000_000, c: commitment })
  const checkpointBody = formatCheckpoint({
    origin: 'clex.in/chain',
    size: 1n,
    root: leafHash(entryBytes),
    extensions: [],
  })
  const logSeed = new Uint8Array(32).fill(1)
  const logKey = verifierKeyForSeed('clex-log', logSeed)
  let checkpoint = signNote(checkpointBody, 'clex-log', logSeed)
  const witnessSeeds = [2, 3, 4].map(value => new Uint8Array(32).fill(value))
  const witnessKeys = witnessSeeds.map((seed, index) =>
    verifierKeyForCosignerSeed(`witness-${index + 1}`, seed))
  const timestamp = Math.floor(Date.now() / 1000)
  witnessSeeds.slice(0, 2).forEach((seed, index) => {
    const name = `witness-${index + 1}`
    const signature = encodeBase64(cosignCheckpoint(checkpointBody, name, seed, timestamp))
    checkpoint = `${checkpoint.trimEnd()}\n— ${name} ${signature}\n`
  })
  return {
    logKey,
    witnessKeys,
    proof: {
      ...coordinates,
      receipt: {
        v: 1 as const,
        origin: 'clex.in/chain',
        index: 0,
        entry: encodeBase64(entryBytes),
        checkpoint,
        proof: [],
      },
    },
  }
}

describe('chain proof verification', () => {
  it('passes a valid record, signed receipt, inclusion proof and witness quorum', async () => {
    const fixture = signedProof()
    const result = await verifyChainProof(fixture.proof, fixture.logKey, fixture.witnessKeys)
    expect(result.status).toBe('pass')
    expect(result.steps.every(item => item.status === 'pass')).toBe(true)
  })

  it('fails when the public ledger record has been tampered with', async () => {
    const fixture = signedProof()
    const result = await verifyChainProof({
      ...fixture.proof,
      record_hash: '0'.repeat(64),
    }, fixture.logKey, fixture.witnessKeys)
    expect(result.status).toBe('fail')
    expect(result.steps.find(item => item.id === 'record')?.status).toBe('fail')
    expect(result.steps.find(item => item.id === 'commitment')?.status).toBe('fail')
  })

  it('leaves witness verification pending when three pinned keys are unavailable', async () => {
    const fixture = signedProof()
    const result = await verifyChainProof(fixture.proof, fixture.logKey, [])
    expect(result.status).toBe('pending')
    expect(result.steps.find(item => item.id === 'signature')?.status).toBe('pass')
    expect(result.steps.find(item => item.id === 'cosignatures')).toMatchObject({
      status: 'pending',
      message: 'Configure all 3 pinned witness keys.',
    })
  })

  it('does not pass when verification keys are not configured', async () => {
    const fixture = signedProof()
    const result = await verifyChainProof(fixture.proof, '', fixture.witnessKeys)
    expect(result.status).toBe('pending')
    expect(result.steps.find(item => item.id === 'signature')).toMatchObject({
      status: 'pending',
      message: 'Verification keys not configured.',
    })
    expect(result.steps.find(item => item.id === 'inclusion')?.status).toBe('pending')
  })
})
