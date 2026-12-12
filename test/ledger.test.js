// /api/ledger: the public per-swap record behind the volume, with private swaps left out
import { describe, it, expect, beforeEach, afterEach, vi } from 'vitest'
const { onRequestGet } = await import('../functions/api/ledger.js')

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
const H = (c) => c.repeat(64)
// NEAR records carry rf: 1 (Merit's referral confirmed) unless a test says otherwise
const rec = (done, usd, fc, s = 'near', extra = {}) => ({ name: 't:' + Math.random(), metadata: { done, usd, fc, tc: 'BTC', f: 'ETH', t: 'BTC', s, d: 'bc1qsecretaddress', xi: H('a'), xo: H('b'), ...(s === 'near' ? { rf: 1 } : {}), ...extra } })
async function call(env, query) {
  const tasks = []
  const res = await onRequestGet({ request: new Request(`https://meritswap.com/api/ledger?${query}`), env, waitUntil: (p) => tasks.push(p) })
  await Promise.all(tasks)
  return { status: res.status, body: await res.json() }
}
const T = Date.parse('2026-12-07T10:00:00Z')

beforeEach(() => {
  vi.useFakeTimers(); vi.setSystemTime(new Date('2026-12-12T12:00:00Z'))
  globalThis.caches = { default: { match: async () => undefined, put: async () => {} } }
})
afterEach(() => { vi.useRealTimers(); vi.unstubAllGlobals() })

describe('/api/ledger', () => {
  it('lists each completed swap with its transactions, and totals the listed swaps by sending chain', async () => {
    const env = { ERRLOG: kv([rec(T, 100.004, 'ETH'), rec(T + 1000, 50, 'BTC', 'relay', { tc: 'SOL', xo: '' })]) }
    const { status, body } = await call(env, 'date=2026-12-07')
    expect(status).toBe(200)
    expect(body).toMatchObject({ date: '2026-12-07', final: true, volumeUsd: 150, count: 2, chains: { ethereum: 100, bitcoin: 50 } })
    expect(body.swaps[0]).toEqual({
      time: '2026-12-07T10:00:00.000Z', route: 'near', from: { asset: 'ETH', chain: 'ethereum' }, to: { asset: 'BTC', chain: 'bitcoin' },
      usd: 100, inTx: H('a'), inUrl: `https://etherscan.io/tx/0x${H('a')}`, outTx: H('b'), outUrl: `https://mempool.space/tx/${H('b')}`,
    })
    expect(body.swaps[1].outTx).toBeUndefined()
  })

  it('never lists private swaps, duplicates, swaps without an input transaction or other days', async () => {
    const env = { ERRLOG: kv([rec(T, 10, 'ETH'), rec(T, 900, 'BTC', 'houdini'), rec(T, 70, 'ETH', 'near', { dup: 1 }), rec(T, 5, 'ETH', 'bob', { xi: '', xr: 3 }), rec(T - DAY, 999, 'ETH'), rec(null, 1, 'ETH')]) }
    const { body } = await call(env, 'date=2026-12-07')
    expect(body).toMatchObject({ volumeUsd: 10, count: 1 })
    expect(JSON.stringify(body)).not.toContain('bc1qsecretaddress')
  })

  it('leaves out NEAR swaps without Merit\'s referral and Maya swaps, which nothing ties to Merit', async () => {
    const env = { ERRLOG: kv([rec(T, 10, 'ETH'), rec(T, 50, 'ETH', 'near', { rf: 0 }), rec(T, 70, 'BTC', 'maya')]) }
    expect((await call(env, 'date=2026-12-07')).body).toMatchObject({ volumeUsd: 10, count: 1 })
  })

  it('links THORChain swaps to the THORChain explorer and names unmapped chains "other"', async () => {
    const env = { ERRLOG: kv([rec(T, 20, 'TRON', 'thorchain', { xi: 'C0FFEE'.padEnd(64, '0').toUpperCase(), xo: H('B') }), rec(T, 3, 'NEWCHAIN')]) }
    const { body } = await call(env, 'date=2026-12-07')
    const thor = body.swaps.find((s) => s.route === 'thorchain')
    expect(thor.inUrl).toMatch(/^https:\/\/runescan\.io\/tx\/C0FFEE/)
    expect(thor.outUrl).toBe(`https://mempool.space/tx/${H('b')}`)
    expect(body.chains).toEqual({ tron: 20, other: 3 })
    expect(body.swaps.find((s) => s.from.chain === 'other').inUrl).toBeUndefined()
  })

  it('reads older records once and keeps their transaction ids in the summary', async () => {
    const old = rec(T, 40, 'ETH', 'relay', { xi: undefined, xo: undefined })
    const env = { ERRLOG: kv([old]) }
    env.ERRLOG.store.set(old.name, JSON.stringify({ track: 'x', done: T, tx: { in: H('c'), out: H('d') } }))
    const { body } = await call(env, 'date=2026-12-07')
    expect(body.swaps[0]).toMatchObject({ inTx: H('c'), outTx: H('d') })
    expect(env.ERRLOG.store.get('meta:' + old.name)).toMatchObject({ xi: H('c'), xo: H('d'), usd: 40 })
  })

  it('asks the route for the transactions of records that never stored them, and gives up after three failed tries', async () => {
    const tk = (a) => btoa(JSON.stringify({ v: 1, s: 'near', a, d: '0xdest', f: { id: 'ETH.ETH', chain: 'ETH' }, t: { id: 'BTC.BTC', chain: 'BTC' } })).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '')
    const ok = rec(T, 40, 'ETH', 'near', { xi: '', xo: '' }), bad = rec(T, 9, 'ETH', 'near', { xi: '', xo: '', xr: 1 })
    const env = { ERRLOG: kv([ok, bad]) }
    env.ERRLOG.store.set(ok.name, JSON.stringify({ track: tk('0xdeposit'), created: T - 600e3, done: T }))
    env.ERRLOG.store.set(bad.name, JSON.stringify({ track: tk('0xother'), created: T - 600e3, done: T }))
    vi.stubGlobal('fetch', vi.fn(async (u) => new Response(JSON.stringify(String(u).includes('0xdeposit')
      ? { status: 'SUCCESS', updatedAt: new Date(T).toISOString(), quoteResponse: { quoteRequest: { referral: 'merit' } }, swapDetails: { amountInUsd: '40', originChainTxHashes: [{ hash: '0x' + H('e') }], destinationChainTxHashes: [{ hash: H('f') }] } }
      : { status: 'FAILED' }))))
    expect((await call(env, 'date=2026-12-07')).status).toBe(503) // the failed one gets another try
    expect(env.ERRLOG.store.get('meta:' + ok.name)).toMatchObject({ xi: '0x' + H('e'), xo: H('f') })
    expect(JSON.parse(env.ERRLOG.store.get(ok.name)).tx.in).toBe('0x' + H('e'))
    expect(env.ERRLOG.store.get('meta:' + bad.name).xr).toBe(2)
    ok.metadata = env.ERRLOG.store.get('meta:' + ok.name); bad.metadata = env.ERRLOG.store.get('meta:' + bad.name)
    const { status, body } = await call(env, 'date=2026-12-07')
    expect(status).toBe(200) // third failure: left out for good
    expect(body).toMatchObject({ count: 1, volumeUsd: 40 })
    expect(body.swaps[0].inUrl).toBe('https://etherscan.io/tx/0x' + H('e'))
  })

  it('stores finished days only, and returns the stored list past the record window or 410 without one', async () => {
    const env = { ERRLOG: kv([rec(T, 100, 'ETH'), rec(Date.parse('2026-12-12T09:00:00Z'), 5, 'ETH')]) }
    expect((await call(env, 'date=2026-12-12')).body.final).toBe(false)
    expect(env.ERRLOG.store.has('led:d:2026-12-12')).toBe(false)
    await call(env, 'date=2026-12-07')
    expect(JSON.parse(env.ERRLOG.store.get('led:d:2026-12-07')).volumeUsd).toBe(100)
    env.ERRLOG.store.set('led:d:2026-08-01', JSON.stringify({ date: '2026-08-01', final: true, volumeUsd: 12, count: 1, chains: { bitcoin: 12 }, swaps: [] }))
    expect((await call(env, 'date=2026-08-01')).body.volumeUsd).toBe(12)
    expect((await call(env, 'date=2026-08-02')).status).toBe(410)
  })

  it('fails instead of answering with a partial day', async () => {
    expect((await call({ ERRLOG: kv([rec(T, 1, 'ETH')], { complete: false }) }, 'date=2026-12-07')).status).toBe(503)
    expect((await call({}, 'date=2026-12-07')).status).toBe(503)
    expect((await call({ ERRLOG: kv([]) }, 'date=7-12-2026')).status).toBe(400)
  })
})
