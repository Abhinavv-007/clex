import { readFileSync } from 'node:fs'
import { describe, expect, it } from 'vitest'
import type { Env } from './types'
import chain from './index'

const siteSecurityTxt = readFileSync(
  new URL('../../web/public/.well-known/security.txt', import.meta.url).pathname,
  'utf8',
)
const url = 'https://chain.example.test/.well-known/security.txt?source=test'
const securityHeaders = [
  'content-type',
  'x-content-type-options',
  'content-security-policy',
  'referrer-policy',
  'cache-control',
]

function expectSecurityHeaders(response: Response) {
  expect(response.headers.get('content-type')).toBe('text/plain; charset=utf-8')
  expect(response.headers.get('x-content-type-options')).toBe('nosniff')
  expect(response.headers.get('content-security-policy')).toBe(
    "default-src 'none'; frame-ancestors 'none'",
  )
  expect(response.headers.get('referrer-policy')).toBe('no-referrer')
  expect(response.headers.get('cache-control')).toBe('no-store')
}

describe('chain security.txt', () => {
  it('serves the Pages policy with an origin-specific Canonical and handles HEAD', async () => {
    const env = { ALLOWED_ORIGIN: '*' } as Env
    const ctx = { waitUntil: () => undefined } as unknown as ExecutionContext
    const request = new Request(url)
    const response = await chain.fetch(request, env, ctx)

    expect(response.status).toBe(200)
    expectSecurityHeaders(response)
    expect(await response.text()).toBe(
      siteSecurityTxt.replace(
        /^Canonical: .*$/m,
        `Canonical: ${new URL('/.well-known/security.txt', url).toString()}`,
      ),
    )

    const head = await chain.fetch(new Request(url, { method: 'HEAD' }), env, ctx)
    expect(head.status).toBe(200)
    expectSecurityHeaders(head)
    for (const header of securityHeaders) {
      expect(head.headers.get(header)).toBe(response.headers.get(header))
    }
    expect(head.body).toBeNull()
    expect(await head.text()).toBe('')
  })
})
