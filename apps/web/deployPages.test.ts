import { readFileSync } from 'node:fs'
import { resolve } from 'node:path'
import { describe, expect, it } from 'vitest'

describe('Pages proof verifier configuration', () => {
  it('uses committed public proof keys instead of Actions Variables', () => {
    const workflow = readFileSync(resolve(process.cwd(), '.github/workflows/deploy-pages.yml'), 'utf8')
    expect(workflow).not.toMatch(/VITE_PROOF_LOG_KEY|VITE_PROOF_WITNESS_KEYS/)
    const keys = readFileSync(resolve(process.cwd(), 'packages/frontend-core/src/lib/chain/publicProofKeys.ts'), 'utf8')
    const app = readFileSync(resolve(process.cwd(), 'packages/frontend-core/src/lib/apps/ChainExplorerApp.svelte'), 'utf8')
    expect(keys).toContain('proof.abhnv.in/app/clex-chain+2b467837+')
    expect(keys).toContain('proof.abhnv.in/root+85b8e1f2+')
    expect(keys).toContain('witness-1.abhnv.in+6950346b+')
    expect(app).toContain('CLEX_CHAIN_LOG_KEY, CLEX_ROOT_LOG_KEY, CLEX_CHAIN_WITNESS_KEYS')
    expect(app).toContain('verifyChainProof(proof, CLEX_CHAIN_LOG_KEY, CLEX_ROOT_LOG_KEY, CLEX_CHAIN_WITNESS_KEYS')
  })
})
