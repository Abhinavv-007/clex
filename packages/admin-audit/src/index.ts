export interface AuditEnv {
  AUDIT_API_BASE?: string
  AUDIT_LOG_ID?: string
  AUDIT_API_KEY?: string
}

export interface AuditContext {
  waitUntil(promise: Promise<unknown>): void
}

const SAFE_META_KEYS = new Set(['method', 'result', 'reason', 'status', 'operation'])

export function sanitizeAuditMeta(meta: Record<string, unknown> = {}): Record<string, string | number | boolean> {
  return Object.fromEntries(
    Object.entries(meta).filter(([key, value]) =>
      SAFE_META_KEYS.has(key) &&
      (typeof value === 'string' || typeof value === 'number' || typeof value === 'boolean'),
    ),
  ) as Record<string, string | number | boolean>
}

export function auditAdminAction(
  ctx: AuditContext,
  env: AuditEnv,
  worker: 'api' | 'vault' | 'chain',
  action: string,
  resource: string,
  meta: Record<string, unknown> = {},
): void {
  if (!env.AUDIT_API_BASE || !env.AUDIT_LOG_ID || !env.AUDIT_API_KEY) return
  const event = {
    id: crypto.randomUUID(),
    actor: 'admin',
    action,
    resource,
    source: `clex-${worker}`,
    ts: Math.floor(Date.now() / 1000),
    meta: sanitizeAuditMeta(meta),
  }
  const endpoint = `${env.AUDIT_API_BASE.replace(/\/+$/, '')}/v1/logs/${encodeURIComponent(env.AUDIT_LOG_ID)}/events`
  ctx.waitUntil((async () => {
    try {
      await fetch(endpoint, {
        method: 'POST',
        headers: {
          Authorization: `Bearer ${env.AUDIT_API_KEY}`,
          'Content-Type': 'application/json',
        },
        body: JSON.stringify(event),
      })
    } catch {
      return
    }
  })())
}

export function auditAdminRequest(
  ctx: AuditContext,
  env: AuditEnv,
  worker: 'api' | 'vault' | 'chain',
  request: Request,
  response: Response,
): void {
  const url = new URL(request.url)
  const path = url.pathname
  const method = request.method.toUpperCase()
  const adminPath = path.match(/(?:\/api\/admin|\/chain\/admin)(\/.*)$/)
  if (!adminPath) return

  const actionPath = adminPath[1]
  const isLogin = method === 'POST' &&
    (actionPath === '/login' || actionPath === '/login/passkey/finish')
  if (!isLogin && !['POST', 'PATCH', 'DELETE', 'PUT'].includes(method)) return
  if (!isLogin && actionPath.endsWith('/begin')) return

  const parts = actionPath.split('/').filter(Boolean)
  const resource = isLogin ? 'admin-session' : `admin/${parts[0] ?? 'root'}`
  const operation = ['revoke', 'restore', 'purge', 'wipe-vault', 'revoke-keys', 'revoke-uploads', 'cleanup', 'logout']
    .find((value) => parts.includes(value)) ?? (method === 'PATCH' ? 'update' : method.toLowerCase())
  auditAdminAction(
    ctx,
    env,
    worker,
    isLogin ? 'admin.login' : 'admin.mutation',
    resource,
    {
      method: isLogin
        ? actionPath.includes('passkey') ? 'passkey' : 'password'
        : method.toLowerCase(),
      operation: isLogin ? undefined : operation,
      result: response.status < 400 ? 'success' : 'failure',
      status: response.status,
    },
  )
}
