// /api/volume: one UTC day's completed volume by sending chain, and what happens after the swap records expire
import { describe, it, expect, beforeEach, afterEach, vi } from 'vitest'
const { onRequestGet } = await import('../functions/api/volume.js')

const DAY = 86400e3
function kv(records = [], { complete = true } = {}) {
  const store = new Map()
  return {
    store,
    list: async () => ({ keys: records, list_complete: complete, cursor: 'c' }),
    get: async (k, type) => { const v = store.get(k); return v == null ? null : type === 'json' ? JSON.parse(v) : v },
    put: async (k, v) => { store.set(k, v) },
  }
}
const rec = (done, usd, fc, extra = {}) => ({ name: 't:' + Math.random(), metadata: { done, usd, fc, ...extra } })
async function call(env, date) {
  const tasks = []
  const res = await onRequestGet({ request: new Request(`https://meritswap.com/api/volume?date=${date}`), env, waitUntil: (p) => tasks.push(p) })
  await Promise.all(tasks)
  return { status: res.status, body: await res.json() }
}

beforeEach(() => {
  vi.useFakeTimers(); vi.setSystemTime(new Date('2026-12-12T12:00:00Z'))
  globalThis.caches = { default: { match: async () => undefined, put: async () => {} } }
})
afterEach(() => vi.useRealTimers())

describe('/api/volume', () => {
  it('totals completed swaps of the day by sending chain, skipping duplicates and other days', async () => {
    const t = Date.parse('2026-12-07T10:00:00Z')
    const env = { ERRLOG: kv([rec(t, 100, 'ETH'), rec(t + 1000, 50.5, 'BTC'), rec(t, 70, 'ETH', { dup: 1 }), rec(t - DAY, 999, 'ETH'), rec(null, 5, 'ETH')]) }
    const { status, body } = await call(env, '2026-12-07')
    expect(status).toBe(200)
    expect(body).toEqual({ date: '2026-12-07', volumeUsd: 150.5, swaps: 2, chains: { ethereum: 100, bitcoin: 50.5 } })
  })

  it('stores a finished day for good, but not the day in progress', async () => {
    const env = { ERRLOG: kv([rec(Date.parse('2026-12-07T10:00:00Z'), 100, 'ETH')]) }
    await call(env, '2026-12-07')
    expect(JSON.parse(env.ERRLOG.store.get('vol:d:2026-12-07')).volumeUsd).toBe(100)
    await call(env, '2026-12-12')
    expect(env.ERRLOG.store.has('vol:d:2026-12-12')).toBe(false)
  })

  it('returns the stored total for a day past the record window, even with no records left', async () => {
    const env = { ERRLOG: kv([]) }
    env.ERRLOG.store.set('vol:d:2026-08-01', JSON.stringify({ date: '2026-08-01', volumeUsd: 1234.5, swaps: 3, chains: { bitcoin: 1234.5 } }))
    const { status, body } = await call(env, '2026-08-01')
    expect(status).toBe(200)
    expect(body.volumeUsd).toBe(1234.5)
  })

  it('answers 410 instead of zero for an old day with no stored total', async () => {
    const env = { ERRLOG: kv([]) }
    const { status, body } = await call(env, '2026-08-01')
    expect(status).toBe(410)
    expect(body.volumeUsd).toBeUndefined()
  })

  it('fails instead of undercounting when the record list is incomplete', async () => {
    const env = { ERRLOG: kv([rec(Date.parse('2026-12-07T10:00:00Z'), 100, 'ETH')], { complete: false }) }
    const { status } = await call(env, '2026-12-07')
    expect(status).toBe(503)
    expect(env.ERRLOG.store.has('vol:d:2026-12-07')).toBe(false)
  })

  it('rejects bad and future dates', async () => {
    const env = { ERRLOG: kv([]) }
    expect((await call(env, '12-07-2026')).status).toBe(400)
    expect((await call(env, '2026-12-20')).status).toBe(400)
  })
})
