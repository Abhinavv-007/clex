import { afterEach, describe, expect, it, vi } from 'vitest'

import { auditAdminAction, auditAdminRequest } from './index'

describe('admin Audit delivery', () => {
  afterEach(() => vi.unstubAllGlobals())

  it('sends one safe event for an admin action', async () => {
    const fetch = vi.fn(async (_input: RequestInfo | URL, _init?: RequestInit) => new Response(null, { status: 202 }))
    vi.stubGlobal('fetch', fetch)
    let delivery: Promise<unknown> | undefined
    auditAdminAction(
      { waitUntil(promise) { delivery = promise } },
      { AUDIT_API_BASE: 'https://audit.example', AUDIT_LOG_ID: 'clex', AUDIT_API_KEY: 'key' },
      'api',
      'admin.login',
      'admin-session',
      { method: 'password', result: 'failure', email: 'private@example.test', ip: '127.0.0.1' },
    )
    await delivery
    expect(fetch).toHaveBeenCalledOnce()
    const [url, init] = fetch.mock.calls[0]
    expect(url).toBe('https://audit.example/v1/logs/clex/events')
    expect(new Headers(init?.headers).get('authorization')).toBe('Bearer key')
    const event = JSON.parse(String(init?.body))
    expect(event).toMatchObject({
      actor: 'admin',
      action: 'admin.login',
      resource: 'admin-session',
      source: 'clex-api',
      meta: { method: 'password', result: 'failure' },
    })
    expect(event).not.toHaveProperty('seq')
    expect(event.meta).not.toHaveProperty('email')
    expect(event.meta).not.toHaveProperty('ip')
  })

  it('does nothing when not configured', () => {
    const waitUntil = vi.fn()
    const fetch = vi.fn()
    vi.stubGlobal('fetch', fetch)
    auditAdminAction({ waitUntil }, {}, 'vault', 'admin.mutation', 'vault')
    expect(waitUntil).not.toHaveBeenCalled()
    expect(fetch).not.toHaveBeenCalled()
  })

  it('swallows Audit delivery failures', async () => {
    vi.stubGlobal('fetch', vi.fn(async () => { throw new Error('offline') }))
    let delivery: Promise<unknown> | undefined
    expect(() => auditAdminAction(
      { waitUntil(promise) { delivery = promise } },
      { AUDIT_API_BASE: 'https://audit.example', AUDIT_LOG_ID: 'clex', AUDIT_API_KEY: 'key' },
      'vault',
      'admin.mutation',
      'vault',
    )).not.toThrow()
    await expect(delivery).resolves.toBeUndefined()
  })

  it('records each login outcome and mutating admin request once', async () => {
    const fetch = vi.fn(async (_input: RequestInfo | URL, _init?: RequestInit) => new Response(null, { status: 202 }))
    vi.stubGlobal('fetch', fetch)
    const pending: Promise<unknown>[] = []
    const ctx = { waitUntil(promise: Promise<unknown>) { pending.push(promise) } }
    const env = { AUDIT_API_BASE: 'https://audit.example', AUDIT_LOG_ID: 'clex', AUDIT_API_KEY: 'key' }
    auditAdminAction(ctx, env, 'api', 'admin.login', 'admin-session', { result: 'success' })
    await Promise.all(pending.splice(0))
    auditAdminAction(ctx, env, 'vault', 'admin.mutation', 'admin/keys', { operation: 'revoke' })
    await Promise.all(pending)
    expect(fetch).toHaveBeenCalledTimes(2)
    expect(JSON.parse(String(fetch.mock.calls[0][1]?.body)).action).toBe('admin.login')
    expect(JSON.parse(String(fetch.mock.calls[1][1]?.body)).action).toBe('admin.mutation')
  })

  it('maps each password login and mutation response to one event', async () => {
    const fetch = vi.fn(async (_input: RequestInfo | URL, _init?: RequestInit) => new Response(null, { status: 202 }))
    vi.stubGlobal('fetch', fetch)
    const pending: Promise<unknown>[] = []
    const ctx = { waitUntil(promise: Promise<unknown>) { pending.push(promise) } }
    const env = { AUDIT_API_BASE: 'https://audit.example', AUDIT_LOG_ID: 'clex', AUDIT_API_KEY: 'key' }
    auditAdminRequest(ctx, env, 'api', new Request('https://api.clex.in/api/admin/login', { method: 'POST' }), new Response(null, { status: 401 }))
    auditAdminRequest(ctx, env, 'api', new Request('https://api.clex.in/api/admin/login/passkey/finish', { method: 'POST' }), new Response(null, { status: 200 }))
    auditAdminRequest(ctx, env, 'vault', new Request(`https://api.clex.in/vault/api/admin/keys/ck_id_${'a'.repeat(32)}/revoke`, { method: 'POST' }), new Response(null, { status: 200 }))
    await Promise.all(pending)
    expect(fetch).toHaveBeenCalledTimes(3)
    expect(JSON.parse(String(fetch.mock.calls[0][1]?.body))).toMatchObject({
      action: 'admin.login',
      meta: { result: 'failure', status: 401 },
    })
    expect(JSON.parse(String(fetch.mock.calls[1][1]?.body))).toMatchObject({
      action: 'admin.login',
      meta: { result: 'success', method: 'passkey' },
    })
    expect(JSON.parse(String(fetch.mock.calls[2][1]?.body))).toMatchObject({
      action: 'admin.mutation',
      resource: 'admin/keys',
      meta: { result: 'success', operation: 'revoke' },
    })
  })
  it('ignores unknown, unauthorized, and unallowlisted mutations', () => {
    const fetch = vi.fn()
    vi.stubGlobal('fetch', fetch)
    const ctx = { waitUntil() {} }
    const env = { AUDIT_API_BASE: 'https://audit.example', AUDIT_LOG_ID: 'clex', AUDIT_API_KEY: 'key' }
    for (const [path, status] of [
      ['/vault/api/admin/unknown/operation', 200],
      ['/vault/api/admin/maintenance/cleanup', 401],
      ['/vault/api/admin/weird-segment', 200],
    ] as const) {
      auditAdminRequest(ctx, env, 'vault',
        new Request(`https://api.clex.in${path}`, { method: 'POST' }),
        new Response(null, { status }))
    }
    expect(fetch).not.toHaveBeenCalled()
  })

  it('logs an authenticated real mutation and a failed login', async () => {
    const fetch = vi.fn(async () => new Response(null, { status: 202 }))
    vi.stubGlobal('fetch', fetch)
    const pending: Promise<unknown>[] = []
    const ctx = { waitUntil(promise: Promise<unknown>) { pending.push(promise) } }
    const env = { AUDIT_API_BASE: 'https://audit.example', AUDIT_LOG_ID: 'clex', AUDIT_API_KEY: 'key' }
    auditAdminRequest(ctx, env, 'vault',
      new Request(`https://api.clex.in/vault/api/admin/keys/ck_id_${'b'.repeat(32)}/revoke`, { method: 'POST' }),
      new Response(null, { status: 200 }))
    auditAdminRequest(ctx, env, 'api',
      new Request('https://api.clex.in/api/admin/login', { method: 'POST' }),
      new Response(null, { status: 401 }))
    await Promise.all(pending)
    expect(fetch).toHaveBeenCalledTimes(2)
    expect(JSON.parse(String(fetch.mock.calls[0][1]?.body))).toMatchObject({
      resource: 'admin/keys',
      meta: { operation: 'revoke', result: 'success' },
    })
    expect(JSON.parse(String(fetch.mock.calls[1][1]?.body))).toMatchObject({
      action: 'admin.login',
      meta: { method: 'password', result: 'failure' },
    })
  })
})
