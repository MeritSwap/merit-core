// Chainflip swaps, and THORChain swaps an API app opened with its own fee, count as MeritSwap volume only when
// MeritSwap's server opened them and the route itself reports them completed. The Chainflip record is a real one.
import { describe, it, expect, afterEach } from 'vitest'
import { verifyDone, openTag, thorAppMsg } from '../functions/_shared/short.js'
import { onRequest } from '../functions/api/[[path]].js'

const env = { TRACK_SECRET: 'test-secret', CF_BROKER_KEY: 'k' }
const realFetch = globalThis.fetch
afterEach(() => { globalThis.fetch = realFetch })
const json = (b, status = 200) => new Response(JSON.stringify(b), { status, headers: { 'content-type': 'application/json' } })

describe('Chainflip volume', () => {
  const ID = '7760919-Bitcoin-82141', DEP = 'bc1p240ztsq8dc6d8mvd32zkh7t2822pdgc2kw0c3hur9rw9em248eesncjuf8', TO = '0xbacf01118527e6865427bb65fa62ab2d8bed5bf6'
  const T0 = 1746791652000
  const st = (o = {}) => ({ state: 'COMPLETED', swapId: '500000', srcAsset: 'BTC', srcChain: 'Bitcoin', destAsset: 'USDT', destChain: 'Ethereum', destAddress: TO, depositChannel: { id: ID, depositAddress: DEP },
    deposit: { amount: '530649', txRef: '0884595f1e677846a140a3446fbb24bf1b7b4943861fa140acedfcf3ec75074f' }, swap: { swappedInputAmount: '529627', swappedIntermediateAmount: '541014214', swappedOutputAmount: '540895123' },
    swapEgress: { amount: '539752454', witnessedAt: 1746793602000, txRef: '0x1fccfde3e33a4b7e363215c40e51684eff8ee812711ac5fcf39944ca174eab1b' }, ...o })
  const rec = async (o = {}) => ({ v: 1, s: 'chainflip', i: ID, a: DEP, d: TO, n: '0.00530649', c: T0, f: { id: 'BTC.BTC' }, t: { id: 'ETH.USDT' }, x: await openTag(env, 'chainflip', ID), ...o })
  const run = async (s = st(), r = {}) => { globalThis.fetch = async (u) => { expect(String(u)).toBe(`https://chainflip-swap.chainflip.io/v2/swaps/${ID}`); return s ? json(s) : json({}, 404) }; return verifyDone(await rec(r), env, T0) }

  it('counts a completed swap at its USDC value and real delivery time', async () => {
    expect(await run()).toMatchObject({ ok: true, usd: 541.014214, ref: `chainflip:${ID}`, at: 1746793602000, tx: { in: expect.any(String), out: expect.any(String) } })
    expect((await run(st({ srcAsset: 'USDC', swap: { swappedInputAmount: '100000000' } }))).usd).toBe(100)
    expect((await run(st({ destAsset: 'USDC', swap: { swappedOutputAmount: '250500000' } }))).usd).toBe(250.5)
  })
  it('never counts one that was not opened here, not completed, or not this swap', async () => {
    expect(await run(st(), { x: undefined })).toBe(null)
    expect(await run(st(), { x: 'A'.repeat(24) })).toBe(null)
    expect(await run(st(), { x: await openTag(env, 'rift', ID) })).toBe(null)
    expect(await run(st({ state: 'SENDING' }))).toBe(null)
    expect(await run(st({ swapEgress: undefined, refundEgress: { amount: '1' } }))).toBe(null)
    expect(await run(st({ destAddress: '0x000000000000000000000000000000000000dEaD' }))).toBe(null)
    expect(await run(st({ depositChannel: { id: ID, depositAddress: 'bc1qother' } }))).toBe(null)
    expect(await run(st({ swapEgress: { amount: '1', witnessedAt: T0 - 86400_000 } }))).toBe(null)
    expect(await run(null)).toBe(null)
  })
  it('the proxy tags the channel it opened with the id Chainflip gives it', async () => {
    globalThis.caches = { default: { match: async () => undefined, put: async () => {}, delete: async () => {} } }
    globalThis.fetch = async () => json([{ id: '1', result: { address: DEP, issued_block: 7760919, channel_id: 82141, source_chain_expiry_block: 896099 } }])
    const body = JSON.stringify([{ id: '1', jsonrpc: '2.0', method: 'broker_request_swap_deposit_address', params: [{ chain: 'Bitcoin', asset: 'BTC' }, { chain: 'Ethereum', asset: 'USDT' }, TO, 0, null, null, null, {}, null] }])
    const r = await onRequest({ request: new Request('https://meritswap.com/api/cfbroker', { method: 'POST', headers: { 'content-type': 'application/json', origin: 'https://meritswap.com', 'cf-connecting-ip': '203.0.113.9' }, body }), env, params: { path: ['cfbroker'] }, waitUntil: () => {} })
    expect(r.status).toBe(200)
    expect((await r.json())[0].result.merit_open).toBe(await openTag(env, 'chainflip', ID))
  })
})

describe('THORChain volume with an app\'s own THORName', () => {
  const TO = '0x86d526d6624abc0178cf7296cd538ecc080a95f1', DEP = 'D9GuaBBfxJpR38aWpHacP7p6VGoA4czy4k'
  const memo = `=:ETH.ETH:${TO}:100/1/0:myapp:30`, now = Date.now()
  const act = (m = memo) => ({ actions: [{ status: 'success', date: String(now * 1e6), height: '1', metadata: { swap: { memo: m, inPriceUSD: '0.1' } }, in: [{ txID: 'A'.repeat(64), coins: [{ asset: 'DOGE.DOGE', amount: '500000000221' }] }], out: [{ txID: 'B'.repeat(64) }] }] })
  const base = { v: 1, s: 'thorchain', a: DEP, n: '5000.00000221', d: TO, m: memo, c: now - 1000, f: { id: 'DOGE.DOGE' }, t: { id: 'ETH.ETH' } }
  const run = async (o, a = act()) => { globalThis.fetch = async () => json(a); return verifyDone({ ...base, ...o }, env, now - 1000) }
  it('counts with the tag, and only for this exact swap', async () => {
    const x = await openTag(env, 'thorchain', thorAppMsg(base))
    expect(await run({ x })).toMatchObject({ ok: true })
    expect(await run({})).toBe(null)
    expect(await run({ x: 'A'.repeat(24) })).toBe(null)
    expect(await run({ x, m: memo.replace('myapp', 'other') })).toBe(null)
    expect(await run({ x, d: '0x000000000000000000000000000000000000dead' })).toBe(null)
    expect(await run({ x }, act(memo.replace('myapp', 'other')))).toBe(null)
  })
  it('swaps tagged merit still count as before', async () => {
    const m = memo.replace('myapp:30', 'merit:0')
    expect(await run({ m }, act(m))).toMatchObject({ ok: true })
  })
})
