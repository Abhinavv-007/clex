import {
  buildTileBytes,
  cosignCheckpoint,
  encodeBase64,
  encodeEntry,
  encodeEntryBundle,
  entryBundlePath,
  formatCheckpoint,
  jcs,
  leafHash,
  rootFromLeaves,
  signNote,
  tilePath,
  verifierKeyForCosignerSeed,
  verifierKeyForSeed,
} from '@driped/proof'
import { createHash } from 'node:crypto'
import { describe, expect, it } from 'vitest'

import { filesForExplorer, verifyChainProof } from './proofVerifier'

const APP_ORIGIN = 'proof.abhnv.in/app/clex-chain'
const ROOT_ORIGIN = 'proof.abhnv.in/root'
const APP_BASE = `https://${APP_ORIGIN}`
const ROOT_BASE = `https://${ROOT_ORIGIN}`

interface FixtureOptions {
  rootWitnessCount?: number
  laterCheckpoint?: boolean
  rootTarget?: 'receipt' | 'current' | 'none'
  rootPadding?: boolean
  tamperRootTile?: boolean
  tamperAppTileFirst?: boolean
}

function checkpointFor(origin: string, entries: Uint8Array[], seed: Uint8Array) {
  const body = formatCheckpoint({
    origin,
    size: BigInt(entries.length),
    root: rootFromLeaves(entries),
    extensions: [],
  })
  return {
    body,
    signed: signNote(body, origin, seed),
    key: verifierKeyForSeed(origin, seed),
  }
}

function addLogResources(
  resources: Map<string, string | Uint8Array>,
  base: string,
  entries: Uint8Array[],
  checkpoint: string,
) {
  const width = entries.length % 256
  const partialWidth = width === 0 ? undefined : width
  resources.set(`${base}/checkpoint`, checkpoint)
  resources.set(`${base}/${entryBundlePath(0, partialWidth)}`, encodeEntryBundle(entries))
  resources.set(`${base}/${tilePath(0, 0, partialWidth)}`, buildTileBytes(entries.map(leafHash)))
}

function signedProof(options: FixtureOptions = {}) {
  const files = [{ category: 'document', type: 'application/pdf', size: 42, hash: null }]
  const filesJson = JSON.stringify(files)
  const timestamp = Math.floor(Date.now() / 1000)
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
  const entryBytes = encodeEntry({ v: 1, kind: 'clex.transfer', t: timestamp, c: commitment })
  const logSeed = new Uint8Array(32).fill(1)
  const receiptCheckpoint = checkpointFor(APP_ORIGIN, [entryBytes], logSeed)
  const currentAppEntries = options.laterCheckpoint
    ? [
      entryBytes,
      encodeEntry({ v: 1, kind: 'clex.transfer', t: timestamp, c: '1'.repeat(64) }),
    ]
    : [entryBytes]
  const currentCheckpoint = options.laterCheckpoint
    ? checkpointFor(APP_ORIGIN, currentAppEntries, logSeed)
    : receiptCheckpoint
  const rootSeed = new Uint8Array(32).fill(5)
  const witnessSeeds = [2, 3, 4].map(value => new Uint8Array(32).fill(value))
  const witnessKeys = witnessSeeds.map((seed, index) =>
    verifierKeyForCosignerSeed(`witness-${index + 1}.abhnv.in`, seed))
  const rootTarget = options.rootTarget ?? 'receipt'
  const rootTargetBody = rootTarget === 'current'
    ? currentCheckpoint.body
    : rootTarget === 'none'
      ? 'checkpoint that is not in either candidate set\n'
      : receiptCheckpoint.body
  const rootEntry = encodeEntry({
    v: 1,
    kind: 'root.checkpoint',
    t: timestamp,
    c: createHash('sha256').update(rootTargetBody).digest('hex'),
  })
  const rootEntries = options.rootPadding
    ? [
      encodeEntry({ v: 1, kind: 'test.padding', t: timestamp, c: 'f'.repeat(64) }),
      rootEntry,
    ]
    : [rootEntry]
  const rootCheckpoint = checkpointFor(ROOT_ORIGIN, rootEntries, rootSeed)
  let rootSignedCheckpoint = rootCheckpoint.signed
  const rootWitnessCount = options.rootWitnessCount ?? 2
  witnessSeeds.slice(0, rootWitnessCount).forEach((seed, index) => {
    const name = `witness-${index + 1}.abhnv.in`
    const signature = encodeBase64(cosignCheckpoint(rootCheckpoint.body, name, seed, timestamp))
    rootSignedCheckpoint = `${rootSignedCheckpoint.trimEnd()}\n— ${name} ${signature}\n`
  })
  const resources = new Map<string, string | Uint8Array>()
  addLogResources(resources, APP_BASE, currentAppEntries, currentCheckpoint.signed)
  addLogResources(resources, ROOT_BASE, rootEntries, rootSignedCheckpoint)
  const fetches: string[] = []
  let tamperedRootTile = false
  let tamperedAppTile = false
  const fetcher: typeof fetch = async (input) => {
    const url = String(input)
    fetches.push(url)
    let body = resources.get(url)
    if (
      body instanceof Uint8Array &&
      options.tamperRootTile &&
      !tamperedRootTile &&
      url === `${ROOT_BASE}/${tilePath(0, 0, rootEntries.length)}`
    ) {
      body = body.slice()
      body[0] = (body[0] ?? 0) ^ 1
      tamperedRootTile = true
    }
    if (
      body instanceof Uint8Array &&
      options.tamperAppTileFirst &&
      !tamperedAppTile &&
      url === `${APP_BASE}/${tilePath(0, 0, currentAppEntries.length)}`
    ) {
      body = body.slice()
      body[32] = (body[32] ?? 0) ^ 1
      tamperedAppTile = true
    }
    if (body === undefined) return new Response(null, { status: 404 })
    if (typeof body === 'string') return new Response(body)
    const buffer = new ArrayBuffer(body.byteLength)
    new Uint8Array(buffer).set(body)
    return new Response(buffer)
  }
  return {
    logKey: receiptCheckpoint.key,
    rootLogKey: rootCheckpoint.key,
    witnessKeys,
    fetcher,
    fetches,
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
        origin: APP_ORIGIN,
        index: 0,
        entry: encodeBase64(entryBytes),
        checkpoint: receiptCheckpoint.signed,
        proof: [],
      },
    },
  }
}

describe('chain proof verification', () => {
  it('passes a valid record when its receipt checkpoint is witnessed in the root log', async () => {
    const fixture = signedProof()
    const result = await verifyChainProof(
      fixture.proof,
      fixture.logKey,
      fixture.rootLogKey,
      fixture.witnessKeys,
      fixture.context,
      fixture.fetcher,
    )
    expect(result.status).toBe('pass')
    expect(result.steps.every(item => item.status === 'pass')).toBe(true)
    expect(result.steps[0]).toMatchObject({ id: 'transfer-details', label: 'Transfer details', status: 'pass' })
    expect(result.steps.find(item => item.id === 'cosignatures')).toMatchObject({
      label: 'Witnessed in the root log',
      status: 'pass',
      message: 'Checkpoint included in the root log, cosigned by 2 of 3 witnesses.',
    })
    expect(result.steps.find(item => item.id === 'public-log')?.status).toBe('pass')
    expect(fixture.fetches).toContain('https://proof.abhnv.in/app/clex-chain/checkpoint')
    expect(fixture.fetches).toContain('https://proof.abhnv.in/app/clex-chain/tile/entries/000.p/1')
    expect(fixture.fetches).toContain('https://proof.abhnv.in/app/clex-chain/tile/0/000.p/1')
    expect(fixture.fetches).toContain('https://proof.abhnv.in/root/checkpoint')
    expect(fixture.fetches).toContain('https://proof.abhnv.in/root/tile/entries/000.p/1')
    expect(result.anchoredFiles).toEqual(fixture.context.displayedFiles)
  })

  it('leaves root-log verification pending when only one witness is valid', async () => {
    const fixture = signedProof({ rootWitnessCount: 1 })
    const result = await verifyChainProof(
      fixture.proof,
      fixture.logKey,
      fixture.rootLogKey,
      fixture.witnessKeys,
      fixture.context,
      fixture.fetcher,
    )
    expect(result.steps.find(item => item.id === 'cosignatures')).toMatchObject({
      status: 'pending',
      message: 'Root checkpoint has 1 of 3 witnesses; 2 required.',
    })
  })

  it('accepts a later root entry after proving app-checkpoint consistency', async () => {
    const fixture = signedProof({ laterCheckpoint: true, rootTarget: 'current' })
    const result = await verifyChainProof(
      fixture.proof,
      fixture.logKey,
      fixture.rootLogKey,
      fixture.witnessKeys,
      fixture.context,
      fixture.fetcher,
    )
    expect(result.steps.find(item => item.id === 'cosignatures')).toMatchObject({
      status: 'pass',
      message: 'Checkpoint included in the root log, cosigned by 2 of 3 witnesses.',
    })
  })

  it('fails when a later app checkpoint has a tampered consistency proof', async () => {
    const fixture = signedProof({
      laterCheckpoint: true,
      rootTarget: 'current',
      tamperAppTileFirst: true,
    })
    const result = await verifyChainProof(
      fixture.proof,
      fixture.logKey,
      fixture.rootLogKey,
      fixture.witnessKeys,
      fixture.context,
      fixture.fetcher,
    )
    expect(result.steps.find(item => item.id === 'cosignatures')).toMatchObject({
      status: 'fail',
      message: 'Receipt checkpoint is not consistent with the current app checkpoint.',
    })
  })

  it('leaves root-log verification pending when no root entry matches', async () => {
    const fixture = signedProof({ rootTarget: 'none' })
    const result = await verifyChainProof(
      fixture.proof,
      fixture.logKey,
      fixture.rootLogKey,
      fixture.witnessKeys,
      fixture.context,
      fixture.fetcher,
    )
    expect(result.steps.find(item => item.id === 'cosignatures')).toMatchObject({
      status: 'pending',
      message: 'Waiting for the next root-log checkpoint (about a minute).',
    })
  })

  it('fails when a root inclusion tile is tampered with', async () => {
    const fixture = signedProof({ rootPadding: true, tamperRootTile: true })
    const result = await verifyChainProof(
      fixture.proof,
      fixture.logKey,
      fixture.rootLogKey,
      fixture.witnessKeys,
      fixture.context,
      fixture.fetcher,
    )
    expect(result.steps.find(item => item.id === 'cosignatures')).toMatchObject({
      status: 'fail',
      message: 'Root-log inclusion proof does not match the signed checkpoint.',
    })
  })

  it('fails when the root checkpoint signature is not trusted', async () => {
    const fixture = signedProof()
    const wrongRootKey = verifierKeyForSeed(ROOT_ORIGIN, new Uint8Array(32).fill(99))
    const result = await verifyChainProof(
      fixture.proof,
      fixture.logKey,
      wrongRootKey,
      fixture.witnessKeys,
      fixture.context,
      fixture.fetcher,
    )
    expect(result.steps.find(item => item.id === 'cosignatures')?.status).toBe('fail')
  })

  it('fails when the public ledger record has been tampered with', async () => {
    const fixture = signedProof()
    const result = await verifyChainProof({
      ...fixture.proof,
      record_hash: '0'.repeat(64),
    }, fixture.logKey, fixture.rootLogKey, fixture.witnessKeys, fixture.context, fixture.fetcher)
    expect(result.status).toBe('fail')
    expect(result.steps.find(item => item.id === 'record')?.status).toBe('fail')
    expect(result.steps.find(item => item.id === 'commitment')?.status).toBe('fail')
  })

  it('fails if the returned file metadata differs from the anchored files hash', async () => {
    const fixture = signedProof()
    const result = await verifyChainProof({
      ...fixture.proof,
      files_json: '[]',
    }, fixture.logKey, fixture.rootLogKey, fixture.witnessKeys, fixture.context, fixture.fetcher)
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
    const result = await verifyChainProof(fixture.proof, fixture.logKey, fixture.rootLogKey, fixture.witnessKeys, {
      ...fixture.context,
      sessionId: 'another-session',
    }, fixture.fetcher)
    expect(result.steps[0]).toMatchObject({
      status: 'fail',
      message: 'Session ID does not match the requested transfer.',
    })
  })

  it('fails if the separately displayed file metadata differs from the anchored files', async () => {
    const fixture = signedProof()
    const result = await verifyChainProof(fixture.proof, fixture.logKey, fixture.rootLogKey, fixture.witnessKeys, {
      ...fixture.context,
      displayedFiles: [{ ...fixture.context.displayedFiles[0], size: 43 }],
    }, fixture.fetcher)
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
    }, fixture.logKey, fixture.rootLogKey, fixture.witnessKeys, fixture.context, fixture.fetcher)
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
    }, fixture.logKey, fixture.rootLogKey, fixture.witnessKeys, fixture.context, fixture.fetcher)
    expect(result.steps.find(item => item.id === 'record')?.status).toBe('pass')
    expect(result.steps.find(item => item.id === 'commitment')?.status).toBe('fail')
    expect(result.anchoredFiles).toBeNull()
    expect(filesForExplorer([...fixture.context.displayedFiles], result)).toEqual(fixture.context.displayedFiles)
  })

  it('leaves root-log witness verification pending when three pinned keys are unavailable', async () => {
    const fixture = signedProof()
    const result = await verifyChainProof(
      fixture.proof,
      fixture.logKey,
      fixture.rootLogKey,
      [],
      fixture.context,
      fixture.fetcher,
    )
    expect(result.status).toBe('pending')
    expect(result.steps.find(item => item.id === 'signature')?.status).toBe('pass')
    expect(result.steps.find(item => item.id === 'cosignatures')).toMatchObject({
      status: 'pending',
      message: 'Configure all 3 pinned witness keys.',
    })
  })

  it('does not pass when verification keys are not configured', async () => {
    const fixture = signedProof()
    const result = await verifyChainProof(
      fixture.proof,
      '',
      fixture.rootLogKey,
      fixture.witnessKeys,
      fixture.context,
      fixture.fetcher,
    )
    expect(result.status).toBe('pending')
    expect(result.steps.find(item => item.id === 'signature')).toMatchObject({
      status: 'pending',
      message: 'Verification keys not configured.',
    })
    expect(result.steps.find(item => item.id === 'inclusion')?.status).toBe('pending')
  })
})
