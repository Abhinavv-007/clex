import { describe, expect, it, vi } from 'vitest'

import worker, { type Env } from './index'

function scheduledEnv(chain?: Env['CHAIN']) {
  const prepare = vi.fn(() => ({
    bind: vi.fn().mockReturnThis(),
    all: vi.fn(async () => ({ results: [] })),
  }))
  const env = {
    DB: { prepare, batch: vi.fn() },
    FILES: { delete: vi.fn() },
    CHAIN: chain,
  } as unknown as Env
  return { env, prepare }
}

describe('vault scheduled work', () => {
  it('calls Chain on every tick and only sweeps deletions at minute zero', async () => {
    const chain = { runScheduled: vi.fn().mockResolvedValue(undefined) }
    const { env, prepare } = scheduledEnv(chain)

    await worker.scheduled({ scheduledTime: Date.UTC(2026, 0, 1, 12, 15) } as ScheduledEvent, env)

    expect(chain.runScheduled).toHaveBeenCalledOnce()
    expect(prepare).not.toHaveBeenCalled()

    await worker.scheduled({ scheduledTime: Date.UTC(2026, 0, 1, 13, 0) } as ScheduledEvent, env)

    expect(chain.runScheduled).toHaveBeenCalledTimes(2)
    expect(prepare).toHaveBeenCalledOnce()
  })

  it('logs Chain errors without preventing the scheduled invocation', async () => {
    const error = new Error('unavailable')
    const chain = { runScheduled: vi.fn().mockRejectedValue(error) }
    const { env, prepare } = scheduledEnv(chain)
    const log = vi.spyOn(console, 'error').mockImplementation(() => {})

    await worker.scheduled({ scheduledTime: Date.UTC(2026, 0, 1, 12, 15) } as ScheduledEvent, env)

    expect(chain.runScheduled).toHaveBeenCalledOnce()
    expect(log).toHaveBeenCalledWith('clex-vault chain scheduled task failed', error)
    expect(prepare).not.toHaveBeenCalled()
    log.mockRestore()
  })
})
