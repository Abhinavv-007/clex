export interface AuditEnv {
  AUDIT_API_BASE?: string
  AUDIT_LOG_ID?: string
  AUDIT_API_KEY?: string
}

export interface AuditContext {
  waitUntil(promise: Promise<unknown>): void
}

type AdminWorker = 'api' | 'vault' | 'chain'

interface AdminMutationRule {
  method: string
  path: RegExp
  resource: string
  operation: string
}

const ADMIN_MUTATION_RULES: Record<AdminWorker, readonly AdminMutationRule[]> = {
  api: [
    { method: 'POST', path: /^\/logout$/, resource: 'logout', operation: 'logout' },
    { method: 'DELETE', path: /^\/sessions\/(?:others|[0-9a-f]{12})$/, resource: 'sessions', operation: 'revoke' },
    { method: 'POST', path: /^\/passkeys\/register\/begin$/, resource: 'passkeys', operation: 'register_begin' },
    { method: 'POST', path: /^\/passkeys\/register\/finish$/, resource: 'passkeys', operation: 'register' },
    { method: 'DELETE', path: /^\/passkeys\/[A-Za-z0-9]+$/, resource: 'passkeys', operation: 'revoke' },
    { method: 'DELETE', path: /^\/transfers\/[A-Za-z0-9]{4,32}$/, resource: 'transfers', operation: 'cancel' },
  ],
  vault: [
    { method: 'PATCH', path: /^\/keys\/(?:ck_id_[0-9a-f]{32}|[A-Za-z0-9_]{1,64})$/, resource: 'keys', operation: 'update' },
    { method: 'POST', path: /^\/keys\/(?:ck_id_[0-9a-f]{32}|[A-Za-z0-9_]{1,64})\/revoke$/, resource: 'keys', operation: 'revoke' },
    { method: 'POST', path: /^\/keys\/(?:ck_id_[0-9a-f]{32}|[A-Za-z0-9_]{1,64})\/restore$/, resource: 'keys', operation: 'restore' },
    { method: 'POST', path: /^\/uploads\/[0-9a-f]{32}\/revoke$/, resource: 'uploads', operation: 'revoke' },
    { method: 'DELETE', path: /^\/attachments\/[0-9a-f]{16,64}$/, resource: 'attachments', operation: 'delete' },
    { method: 'DELETE', path: /^\/secrets\/[a-f0-9]{8,64}$/, resource: 'secrets', operation: 'delete' },
    { method: 'POST', path: /^\/users\/[^/]{1,128}\/revoke-keys$/, resource: 'users', operation: 'revoke_keys' },
    { method: 'POST', path: /^\/users\/[^/]{1,128}\/revoke-uploads$/, resource: 'users', operation: 'revoke_uploads' },
    { method: 'POST', path: /^\/users\/[^/]{1,128}\/wipe-vault$/, resource: 'users', operation: 'wipe_vault' },
    { method: 'POST', path: /^\/users\/[^/]{1,128}\/purge$/, resource: 'users', operation: 'purge' },
    { method: 'POST', path: /^\/maintenance\/cleanup$/, resource: 'maintenance', operation: 'cleanup' },
  ],
  chain: [],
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
  worker: AdminWorker,
  request: Request,
  response: Response,
): void {
  const path = new URL(request.url).pathname
  const method = request.method.toUpperCase()
  const adminPath = worker === 'api'
    ? path.match(/^\/api\/admin(\/.*)$/)
    : worker === 'vault'
      ? path.match(/^\/(?:vault\/)?api\/admin(\/.*)$/)
      : path.match(/^\/(?:chain|api)\/admin(\/.*)$/)
  if (!adminPath) return

  const actionPath = adminPath[1]
  const isLogin = worker === 'api' && method === 'POST' &&
    (actionPath === '/login' || actionPath === '/login/passkey/finish')
  if (!isLogin && [401, 403, 404, 405].includes(response.status)) return
  if (isLogin) {
    auditAdminAction(ctx, env, worker, 'admin.login', 'admin-session', {
      method: actionPath.includes('passkey') ? 'passkey' : 'password',
      result: response.status < 400 ? 'success' : 'failure',
      status: response.status,
    })
    return
  }

  const rule = ADMIN_MUTATION_RULES[worker].find(item =>
    item.method === method && item.path.test(actionPath))
  if (!rule) return

  auditAdminAction(
    ctx,
    env,
    worker,
    'admin.mutation',
    `admin/${rule.resource}`,
    {
      method: rule.method.toLowerCase(),
      operation: rule.operation,
      result: response.status < 400 ? 'success' : 'failure',
      status: response.status,
    },
  )
}
