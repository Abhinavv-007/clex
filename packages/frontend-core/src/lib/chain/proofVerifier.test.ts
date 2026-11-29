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

import { filesForExplorer, verifyChainProof } from './proofVerifier'

function signedProof() {
  const files = [{ category: 'document', type: 'application/pdf', size: 42, hash: null }]
  const filesJson = JSON.stringify(files)
  const ledgerData = JSON.stringify({
    session_id: 'demo',
    sender_chain_id: 'sender-1',
    route: 'local',
    files_hash: createHash('sha256').update(filesJson).digest('hex'),
  })
  const previousHash = '0'.repeat(64)
  const recordHash = createHash('sha256').update(`2:${previousHash}:${ledgerData}`).digest('hex')
  const entryCoordinates = {
    ledger_index: 2,
    previous_hash: previousHash,
    record_hash: recordHash,
    data: ledgerData,
  }
  const commitment = createHash('sha256').update(jcs(entryCoordinates)).digest('hex')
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
    context: {
      sessionId: 'demo',
      senderChainId: 'sender-1',
      route: 'local',
      displayedFiles: files,
    },
    proof: {
      ...entryCoordinates,
      files_json: filesJson,
      sender_chain_id: 'sender-1',
      route: 'local',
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
    const result = await verifyChainProof(fixture.proof, fixture.logKey, fixture.witnessKeys, fixture.context)
    expect(result.status).toBe('pass')
    expect(result.steps.every(item => item.status === 'pass')).toBe(true)
    expect(result.steps[0]).toMatchObject({ id: 'transfer-details', label: 'Transfer details', status: 'pass' })
    expect(result.anchoredFiles).toEqual(fixture.context.displayedFiles)
  })

  it('fails when the public ledger record has been tampered with', async () => {
    const fixture = signedProof()
    const result = await verifyChainProof({
      ...fixture.proof,
      record_hash: '0'.repeat(64),
    }, fixture.logKey, fixture.witnessKeys, fixture.context)
    expect(result.status).toBe('fail')
    expect(result.steps.find(item => item.id === 'record')?.status).toBe('fail')
    expect(result.steps.find(item => item.id === 'commitment')?.status).toBe('fail')
  })

  it('fails if the returned file metadata differs from the anchored files hash', async () => {
    const fixture = signedProof()
    const result = await verifyChainProof({
      ...fixture.proof,
      files_json: '[]',
    }, fixture.logKey, fixture.witnessKeys, fixture.context)
    expect(result.status).toBe('fail')
    expect(result.steps[0]).toMatchObject({
      id: 'transfer-details',
      status: 'fail',
      message: 'File metadata hash does not match the anchored record.',
    })
    expect(result.anchoredFiles).toBeNull()
  })

  it('fails if the anchored session id differs from the requested session', async () => {
    const fixture = signedProof()
    const result = await verifyChainProof(fixture.proof, fixture.logKey, fixture.witnessKeys, {
      ...fixture.context,
      sessionId: 'another-session',
    })
    expect(result.steps[0]).toMatchObject({
      status: 'fail',
      message: 'Session ID does not match the requested transfer.',
    })
  })

  it('fails if the separately displayed file metadata differs from the anchored files', async () => {
    const fixture = signedProof()
    const result = await verifyChainProof(fixture.proof, fixture.logKey, fixture.witnessKeys, {
      ...fixture.context,
      displayedFiles: [{ ...fixture.context.displayedFiles[0], size: 43 }],
    })
    expect(result.steps[0]).toMatchObject({
      status: 'fail',
      message: 'Displayed metadata does not match the anchored record',
    })
    expect(result.anchoredFiles).toBeNull()
    expect(filesForExplorer([...fixture.context.displayedFiles], result)).toEqual(fixture.context.displayedFiles)
  })

  it('does not return changed files when tampered data breaks the record and commitment', async () => {
    const fixture = signedProof()
    const changedFiles = [{ ...fixture.context.displayedFiles[0], size: 43 }]
    const filesJson = JSON.stringify(changedFiles)
    const data = JSON.stringify({
      ...JSON.parse(fixture.proof.data),
      files_hash: createHash('sha256').update(filesJson).digest('hex'),
    })
    const result = await verifyChainProof({
      ...fixture.proof,
      data,
      files_json: filesJson,
    }, fixture.logKey, fixture.witnessKeys, fixture.context)
    expect(result.steps.find(item => item.id === 'record')?.status).toBe('fail')
    expect(result.steps.find(item => item.id === 'commitment')?.status).toBe('fail')
    expect(result.anchoredFiles).toBeNull()
    expect(filesForExplorer([...fixture.context.displayedFiles], result)).toEqual(fixture.context.displayedFiles)
  })

  it('does not return changed files when the receipt commitment fails', async () => {
    const fixture = signedProof()
    const changedFiles = [{ ...fixture.context.displayedFiles[0], size: 43 }]
    const filesJson = JSON.stringify(changedFiles)
    const data = JSON.stringify({
      ...JSON.parse(fixture.proof.data),
      files_hash: createHash('sha256').update(filesJson).digest('hex'),
    })
    const recordHash = createHash('sha256')
      .update(`${fixture.proof.ledger_index}:${fixture.proof.previous_hash}:${data}`)
      .digest('hex')
    const result = await verifyChainProof({
      ...fixture.proof,
      data,
      files_json: filesJson,
      record_hash: recordHash,
    }, fixture.logKey, fixture.witnessKeys, fixture.context)
    expect(result.steps.find(item => item.id === 'record')?.status).toBe('pass')
    expect(result.steps.find(item => item.id === 'commitment')?.status).toBe('fail')
    expect(result.anchoredFiles).toBeNull()
    expect(filesForExplorer([...fixture.context.displayedFiles], result)).toEqual(fixture.context.displayedFiles)
  })

  it('leaves witness verification pending when three pinned keys are unavailable', async () => {
    const fixture = signedProof()
    const result = await verifyChainProof(fixture.proof, fixture.logKey, [], fixture.context)
    expect(result.status).toBe('pending')
    expect(result.steps.find(item => item.id === 'signature')?.status).toBe('pass')
    expect(result.steps.find(item => item.id === 'cosignatures')).toMatchObject({
      status: 'pending',
      message: 'Configure all 3 pinned witness keys.',
    })
  })

  it('does not pass when verification keys are not configured', async () => {
    const fixture = signedProof()
    const result = await verifyChainProof(fixture.proof, '', fixture.witnessKeys, fixture.context)
    expect(result.status).toBe('pending')
    expect(result.steps.find(item => item.id === 'signature')).toMatchObject({
      status: 'pending',
      message: 'Verification keys not configured.',
    })
    expect(result.steps.find(item => item.id === 'inclusion')?.status).toBe('pending')
  })
})
