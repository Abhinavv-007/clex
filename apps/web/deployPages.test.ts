import { readFileSync } from 'node:fs'
import { resolve } from 'node:path'
import { describe, expect, it } from 'vitest'

describe('Pages proof verifier configuration', () => {
  it('passes public proof keys from Actions Variables to the frontend build', () => {
    const workflow = readFileSync(resolve(process.cwd(), '.github/workflows/deploy-pages.yml'), 'utf8')
    expect(workflow).toMatch(/name: Build frontend\s+env:\s+VITE_PROOF_LOG_KEY: \$\{\{ vars\.VITE_PROOF_LOG_KEY \}\}\s+VITE_PROOF_WITNESS_KEYS: \$\{\{ vars\.VITE_PROOF_WITNESS_KEYS \}\}/)
  })
})
