// /api/volume: one UTC day's completed volume by sending chain and by route, and what happens after the records expire
import { describe, it, expect, beforeEach, afterEach, vi } from 'vitest'
const { onRequestGet } = await import('../functions/api/volume.js')

const DAY = 86400e3
function kv(records = [], { complete = true } = {}) {
  const store = new Map()
  return {
    store,
    list: async () => ({ keys: records, list_complete: complete, cursor: 'c' }),
    get: async (k, type) => { const v = store.get(k); return v == null ? null : type === 'json' ? JSON.parse(v) : v },
    put: async (k, v, opt) => { store.set(k, v); if (opt?.metadata) store.set('meta:' + k, opt.metadata) },
  }
}
// NEAR records carry rf: 1 (merit referral confirmed) unless a test says otherwise
const rec = (done, usd, fc, s = 'near', extra = {}) => ({ name: 't:' + Math.random(), metadata: { done, usd, fc, s, ...(s === 'near' ? { rf: 1 } : {}), ...extra } })
const track = (o) => btoa(JSON.stringify({ v: 1, s: 'near', a: '0xdeposit', d: '0xdest', f: { id: 'eth' }, t: { id: 'btc' }, ...o })).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '')
async function call(env, query) {
  const tasks = []
  const res = await onRequestGet({ request: new Request(`https://meritswap.com/api/volume?${query}`), env, waitUntil: (p) => tasks.push(p) })
  await Promise.all(tasks)
  return { status: res.status, body: await res.json() }
}
const T = Date.parse('2026-12-07T10:00:00Z')

beforeEach(() => {
  vi.useFakeTimers(); vi.setSystemTime(new Date('2026-12-12T12:00:00Z'))
  globalThis.caches = { default: { match: async () => undefined, put: async () => {} } }
})
afterEach(() => { vi.useRealTimers(); vi.unstubAllGlobals() })

describe('/api/volume', () => {
  it('totals completed swaps of the day by sending chain, skipping duplicates and other days', async () => {
    const env = { ERRLOG: kv([rec(T, 100, 'ETH'), rec(T + 1000, 50.5, 'BTC', 'thorchain'), rec(T, 70, 'ETH', 'near', { dup: 1 }), rec(T - DAY, 999, 'ETH'), rec(null, 5, 'ETH')]) }
    const { status, body } = await call(env, 'date=2026-12-07')
    expect(status).toBe(200)
    expect(body).toMatchObject({ date: '2026-12-07', final: true, volumeUsd: 150.5, swaps: 2, chains: { ethereum: 100, bitcoin: 50.5 } })
  })

  it('splits the day by route, and ?source returns one route alone', async () => {
    const env = { ERRLOG: kv([rec(T, 100, 'ETH'), rec(T, 20, 'XRP'), rec(T, 50, 'BTC', 'thorchain'), rec(T, 9, 'XMR', 'houdini')]) }
    const all = (await call(env, 'date=2026-12-07')).body
    expect(Object.keys(all.sources)).toEqual(['houdini', 'near', 'thorchain'])
    const { body } = await call(env, 'date=2026-12-07&source=near')
    expect(body).toEqual({ date: '2026-12-07', final: true, source: 'near', volumeUsd: 120, swaps: 2, chains: { ethereum: 100, ripple: 20 } })
    expect((await call(env, 'date=2026-12-07&source=relay')).body).toMatchObject({ volumeUsd: 0, swaps: 0, chains: {} })
  })

  it('makes the chain values add up to the total, and names unmapped chains "other"', async () => {
    const env = { ERRLOG: kv([rec(T, 0.004, 'ETH'), rec(T, 0.004, 'ETH'), rec(T, 10.006, 'BTC'), rec(T, 3, 'NEWCHAIN')]) }
    const { body } = await call(env, 'date=2026-12-07')
    expect(body.chains).toEqual({ ethereum: 0.01, bitcoin: 10.01, other: 3 })
    expect(body.volumeUsd).toBe(13.02)
  })

  it('marks the running day as not final and stores only finished days', async () => {
    const env = { ERRLOG: kv([rec(T, 100, 'ETH'), rec(Date.parse('2026-12-12T09:00:00Z'), 5, 'ETH')]) }
    expect((await call(env, 'date=2026-12-12')).body.final).toBe(false)
    expect(env.ERRLOG.store.has('vol:d:2026-12-12')).toBe(false)
    await call(env, 'date=2026-12-07')
    expect(JSON.parse(env.ERRLOG.store.get('vol:d:2026-12-07')).sources.near.volumeUsd).toBe(100)
  })

  it('returns the stored totals for a day past the record window, even with no records left', async () => {
    const env = { ERRLOG: kv([]) }
    env.ERRLOG.store.set('vol:d:2026-08-01', JSON.stringify({ date: '2026-08-01', final: true, volumeUsd: 1234.5, swaps: 3, chains: { bitcoin: 1234.5 }, sources: { near: { volumeUsd: 1234.5, swaps: 3, chains: { bitcoin: 1234.5 } } } }))
    expect((await call(env, 'date=2026-08-01')).body.volumeUsd).toBe(1234.5)
    expect((await call(env, 'date=2026-08-01&source=near')).body.volumeUsd).toBe(1234.5)
  })

  it('answers 410 instead of zero for an old day with no stored totals', async () => {
    const { status, body } = await call({ ERRLOG: kv([]) }, 'date=2026-08-01&source=near')
    expect(status).toBe(410)
    expect(body.volumeUsd).toBeUndefined()
  })

  it('fails instead of answering zero when the day cannot be totalled in full', async () => {
    const env = { ERRLOG: kv([rec(T, 100, 'ETH')], { complete: false }) }
    expect((await call(env, 'date=2026-12-07')).status).toBe(503)
    expect(env.ERRLOG.store.has('vol:d:2026-12-07')).toBe(false)
    expect((await call({}, 'date=2026-12-07')).status).toBe(503)
  })

  it('keeps NEAR swaps without the merit referral out of source=near', async () => {
    const env = { ERRLOG: kv([rec(T, 100, 'ETH'), rec(T, 40, 'ETH', 'near', { rf: 0 })]) }
    const all = (await call(env, 'date=2026-12-07')).body
    expect(all.volumeUsd).toBe(140)
    expect(all.sources.nearuntagged).toMatchObject({ volumeUsd: 40, swaps: 1 })
    expect((await call(env, 'date=2026-12-07&source=near')).body).toMatchObject({ volumeUsd: 100, swaps: 1, chains: { ethereum: 100 } })
  })

  it('checks older NEAR records with 1Click once and keeps the result', async () => {
    const tagged = rec(T, 100, 'ETH', 'near', { rf: undefined }), bare = rec(T, 30, 'BTC', 'near', { rf: undefined })
    const env = { ERRLOG: kv([tagged, bare]) }
    env.ERRLOG.store.set(tagged.name, JSON.stringify({ track: track({ a: '0xaaa' }), done: T }))
    env.ERRLOG.store.set(bare.name, JSON.stringify({ track: track({ a: '0xbbb' }), done: T }))
    const fetch = vi.fn(async (url) => new Response(JSON.stringify({ quoteResponse: { quoteRequest: url.includes('0xaaa') ? { referral: 'merit' } : {} } })))
    vi.stubGlobal('fetch', fetch)
    const { body } = await call(env, 'date=2026-12-07&source=near')
    expect(body).toMatchObject({ volumeUsd: 100, swaps: 1, chains: { ethereum: 100 } })
    expect(fetch).toHaveBeenCalledTimes(2)
    expect(env.ERRLOG.store.get('meta:' + tagged.name).rf).toBe(1)
    expect(env.ERRLOG.store.get('meta:' + bare.name).rf).toBe(0)
    expect(JSON.parse(env.ERRLOG.store.get(bare.name)).rf).toBe(0)
  })

  it('fails instead of guessing when an older NEAR record cannot be checked', async () => {
    const old = rec(T, 100, 'ETH', 'near', { rf: undefined })
    const env = { ERRLOG: kv([old]) }
    env.ERRLOG.store.set(old.name, JSON.stringify({ track: track({}), done: T }))
    vi.stubGlobal('fetch', vi.fn(async () => new Response('busy', { status: 503 })))
    expect((await call(env, 'date=2026-12-07&source=near')).status).toBe(503)
    expect(env.ERRLOG.store.has('vol:d:2026-12-07')).toBe(false)
  })

  it('rejects bad dates, future dates and malformed sources', async () => {
    const env = { ERRLOG: kv([]) }
    expect((await call(env, 'date=12-07-2026')).status).toBe(400)
    expect((await call(env, 'date=2026-12-20')).status).toBe(400)
    expect((await call(env, 'date=2026-12-07&source=NEAR!')).status).toBe(400)
  })
})
