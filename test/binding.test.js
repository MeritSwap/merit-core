// A completed swap only counts as Merit's when the route ties it to Merit: someone else's swap found on-chain can't be
// added to Merit's volume with a made-up tracking record.
import { describe, it, expect, afterEach, vi } from 'vitest'
import { verifyDone, openTag, recordLimited, RECORD_MAX } from '../functions/_shared/short.js'

const env = { TRACK_SECRET: 'test-secret' }
const NOW = Date.parse('2026-12-07T12:00:00Z')
const stub = (fn) => vi.stubGlobal('fetch', vi.fn(async (u) => new Response(JSON.stringify(fn(String(u))), { status: 200 })))
afterEach(() => { vi.unstubAllGlobals(); vi.useRealTimers() })

describe('verifyDone binding', () => {
  const thorRec = { s: 'thorchain', a: 'bc1qvault', d: '0xdest', n: '0.01', f: { id: 'BTC.BTC' }, t: { id: 'ETH.ETH' }, c: NOW }
  const action = (memo) => ({ actions: [{ status: 'success', date: String((NOW + 60_000) * 1e6), height: '1', in: [{ txID: 'A'.repeat(64), coins: [{ asset: 'BTC.BTC', amount: '1000000' }] }], out: [], metadata: { swap: { memo, inPriceUSD: '90000' } } }] })

  it('THORChain: counts a swap whose memo names Merit as affiliate', async () => {
    stub(() => action('=:ETH.ETH:0xdest:0/1/0:merit:0'))
    expect((await verifyDone(thorRec, env, NOW))?.ok).toBe(true)
  })
  it('THORChain: never counts a swap without Merit\'s tag, even with the same address and amount', async () => {
    stub(() => action('=:ETH.ETH:0xdest:0/1/0:otherapp:30'))
    expect(await verifyDone(thorRec, env, NOW)).toBe(null)
    stub(() => action('=:ETH.ETH:0xdest:0/1/0'))
    expect(await verifyDone(thorRec, env, NOW)).toBe(null)
  })

  const relayRec = { s: 'relay', a: '0xdeposit', d: '0xdest', f: { id: 'ETH.ETH' }, t: { id: 'BTC.BTC' } }
  const relayAnswer = (referrer) => ({ requests: [{ id: '0xr1', status: 'success', depositAddress: '0xdeposit', createdAt: NOW + 1000, updatedAt: NOW + 5000, ...(referrer ? { referrer } : {}), data: { inTxs: [{ hash: '0x' + 'a'.repeat(64) }] } }] })
  it('Relay: counts only requests carrying Merit\'s referrer', async () => {
    stub(() => relayAnswer('meritswap.com'))
    expect((await verifyDone(relayRec, env, NOW))?.ok).toBe(true)
    stub(() => relayAnswer('otherapp.xyz'))
    expect(await verifyDone(relayRec, env, NOW)).toBe(null)
    stub(() => relayAnswer(null))
    expect(await verifyDone(relayRec, env, NOW)).toBe(null)
  })

  it('BOB Gateway: counts an order only with the open tag Merit issued for that order', async () => {
    stub(() => ({ status: { success: { received_tokens: [{ txHash: '0x' + 'b'.repeat(64) }] } }, srcInfo: { usd: 100, txHash: 'c'.repeat(64) } }))
    const tag = await openTag(env, 'bob', 'order-1')
    const bob = (over) => ({ s: 'bob', i: 'order-1', a: 'bc1qdep', d: '0xdest', f: { id: 'BTC.BTC' }, t: { id: 'ETH.USDT' }, ...over })
    expect((await verifyDone(bob({ x: tag }), env, NOW))?.ok).toBe(true)
    expect(await verifyDone(bob({}), env, NOW)).toBe(null)
    expect(await verifyDone(bob({ x: await openTag(env, 'bob', 'order-2') }), env, NOW)).toBe(null)
    expect(await verifyDone(bob({ x: tag }), { TRACK_SECRET: 'another-secret' }, NOW)).toBe(null)
  })
})

describe('recordLimited', () => {
  it('allows a normal number of new records per hour and then refuses', async () => {
    globalThis.caches = { default: { match: async () => undefined, put: async () => {} } }
    const req = new Request('https://meritswap.com/api/t', { headers: { 'cf-connecting-ip': '203.0.113.9' } })
    for (let i = 0; i < RECORD_MAX; i++) expect(await recordLimited(req)).toBe(false)
    expect(await recordLimited(req)).toBe(true)
    const other = new Request('https://meritswap.com/api/t', { headers: { 'cf-connecting-ip': '203.0.113.10' } })
    expect(await recordLimited(other)).toBe(false)
  })
})

describe('proxy open tag', () => {
  it('adds Merit\'s open tag to a new BOB Gateway order, for that order id only', async () => {
    const { onRequest } = await import('../functions/api/[[path]].js')
    globalThis.caches = { default: { match: async () => undefined, put: async () => {} } }
    vi.stubGlobal('fetch', vi.fn(async () => new Response(JSON.stringify({ onramp: { order_id: 'order-9', address: 'bc1qdep' } }), { status: 200, headers: { 'content-type': 'application/json' } })))
    const request = new Request('https://meritswap.com/api/bob/v4/create-order', { method: 'POST', headers: { 'content-type': 'application/json', 'cf-connecting-ip': '198.51.100.7' }, body: JSON.stringify({ onramp: {} }) })
    const res = await onRequest({ request, env, params: { path: ['bob', 'v4', 'create-order'] }, waitUntil: () => {} })
    const j = await res.json()
    expect(j.merit_open).toBe(await openTag(env, 'bob', 'order-9'))
    expect(j.onramp.address).toBe('bc1qdep')
  })
})

describe('proxy: Garden (prices only)', () => {
  const call = async (path, { method = 'GET', search = '', env: e = { ...env, GARDEN_APP_ID: 'app-key' } } = {}) => {
    const { onRequest } = await import('../functions/api/[[path]].js')
    globalThis.caches = { default: { match: async () => undefined, put: async () => {} } }
    const seen = []
    vi.stubGlobal('fetch', vi.fn(async (u, init) => { seen.push({ u, init }); return new Response('{"status":"Ok","result":[]}', { status: 200, headers: { 'content-type': 'application/json' } }) }))
    const request = new Request(`https://meritswap.com/api/garden/${path}${search}`, { method, headers: { 'cf-connecting-ip': '198.51.100.9' }, body: method === 'POST' ? '{}' : undefined })
    const res = await onRequest({ request, env: e, params: { path: ['garden', ...path.split('/')] }, waitUntil: () => {} })
    return { res, seen }
  }
  it('forwards a quote with Merit\'s key in the header, never in the URL', async () => {
    const { res, seen } = await call('v2/quote', { search: '?from=bitcoin:btc&to=solana:sol&from_amount=100000' })
    expect(res.status).toBe(200)
    expect(seen[0].u).toBe('https://api.garden.finance/v2/quote?from=bitcoin:btc&to=solana:sol&from_amount=100000')
    expect(seen[0].init.headers['garden-app-id']).toBe('app-key')
  })
  it('refuses opening orders, other paths and non-GET methods', async () => {
    expect((await call('v2/orders')).res.status).toBe(404)
    expect((await call('v2/orders', { method: 'POST' })).res.status).toBe(405)
    expect((await call('v2/apps/earnings')).res.status).toBe(404)
  })
  it('refuses an affiliate fee added from outside', async () => {
    const { res, seen } = await call('v2/quote', { search: '?from=bitcoin:btc&to=solana:sol&from_amount=100000&affiliate_fee=50' })
    expect(res.status).toBe(403)
    expect(seen.length).toBe(0)
  })
  it('answers 503 without calling Garden when no key is set', async () => {
    const { res, seen } = await call('v2/quote', { search: '?from=bitcoin:btc&to=solana:sol&from_amount=100000', env: { ...env } })
    expect(res.status).toBe(503)
    expect(seen.length).toBe(0)
  })
})
