declare module 'cloudflare:workers' {
  export class WorkerEntrypoint<Env = unknown> {
    constructor(ctx: ExecutionContext, env: Env)
    protected readonly ctx: ExecutionContext
    protected readonly env: Env
  }
}
