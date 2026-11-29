import { createHash } from 'node:crypto'
import { readFileSync, readdirSync } from 'node:fs'
import { dirname, join, relative, resolve } from 'node:path'
import { fileURLToPath } from 'node:url'

import { describe, expect, it } from 'vitest'

const repoRoot = resolve(dirname(fileURLToPath(import.meta.url)), '../../../../../')

function filesUnder(directory: string, current = directory): string[] {
  return readdirSync(current, { withFileTypes: true }).flatMap((entry) => {
    const fullPath = join(current, entry.name)
    return entry.isDirectory() ? filesUnder(directory, fullPath) : [relative(repoRoot, fullPath)]
  })
}

describe('vendored Driped Proof provenance', () => {
  it('matches the pinned source commit and distribution hash', () => {
    const [sourceCommit, hashLine] = readFileSync(join(repoRoot, 'vendor/@driped/VERSION'), 'utf8').trim().split('\n')
    expect(sourceCommit).toBe('67766967b76e6810db6b7614e00f3ec1952964e5')
    const expectedHash = hashLine.replace('proof dist sha256:', '')
    const packageDir = join(repoRoot, 'packages/driped-proof')
    const manifest = filesUnder(join(packageDir, 'dist')).sort()
      .map((path) => `${createHash('sha256').update(readFileSync(join(repoRoot, path))).digest('hex')}  ${path.replace(`${relative(repoRoot, packageDir)}/`, '')}\n`)
      .join('')
    expect(createHash('sha256').update(manifest).digest('hex')).toBe(expectedHash)
  })
})
