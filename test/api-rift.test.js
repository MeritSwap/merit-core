// RIFT in the public API (/api/v1): it is offered for the pairs it can carry, its quotes say the rate isn't locked,
// it needs a refund address, it carries an integrator fee only as asked for (see api-fees.test.js), and its order states map to API states.
import { describe, it, expect, beforeAll, afterEach, vi } from 'vitest'

const engine = await import('../src/lib/engine.js')
const apiv1 = await import('../functions/_shared/apiv1.js')

const BTC = { id: 'BTC.BTC', chain: 'BTC', symbol: 'BTC', address: '', priceUSD: 90000, depthUSD: 1e8 }
const ETH = { id: 'ETH.ETH', chain: 'ETH', symbol: 'ETH', address: '', priceUSD: 3000, depthUSD: 1e8 }
const DOGE = { id: 'DOGE.DOGE', chain: 'DOGE', symbol: 'DOGE', address: '', priceUSD: 0.1, depthUSD: 1e7 }
const BTC_ADDR = 'bc1qar0srrr7xfkvy5l643lydnw9re59gtzzwf5mdq'
const ETH_ADDR = '0x52908400098527886E0F7030069857D2E4169EE7'
const realFetch = globalThis.fetch

beforeAll(() => {
  engine.useMetaSource(async () => ({ pieces: { thor: [BTC, ETH, DOGE], maya: [], memoless: [], near: null, relay: null, bob: null, layerswap: null } }))
})
afterEach(() => { globalThis.fetch = realFetch })

const json = (body, status = 200) => new Response(JSON.stringify(body), { status, headers: { 'content-type': 'application/json' } })

describe('RIFT as an API route', () => {
  it('is listed as a route with a name, and needs a refund address', () => {
    expect(engine.API_ROUTES).toContain('rift')
    expect(engine.ROUTE_NAMES.rift).toBe('RIFT')
    expect(engine.NEEDS_REFUND.has('rift')).toBe(true)
    expect(engine.UNLOCKED_RATE.has('rift')).toBe(true)
    expect(() => engine.checkSwapInput({ route: 'rift', from: BTC, to: ETH, destination: ETH_ADDR })).toThrow(/refund_address/)
    expect(engine.checkSwapInput({ route: 'rift', from: BTC, to: ETH, destination: ETH_ADDR, refundAddress: BTC_ADDR }).refund).toBe(BTC_ADDR)
  })

  it('carries only pairs on chains RIFT serves', async () => {
    expect(await engine.routesFor(BTC, ETH)).toContain('rift')
    expect(await engine.routesFor(BTC, DOGE)).not.toContain('rift')
    const list = await engine.listAssets()
    expect(list.find((a) => a.id === 'BTC.BTC').send).toContain('rift')
    expect(list.find((a) => a.id === 'DOGE.DOGE')?.send || []).not.toContain('rift')
  })

  it('prices a pair through the RIFT proxy and refuses one that lacks the fee asked for', async () => {
    const seen = []
    globalThis.fetch = async (url, init) => {
      seen.push(String(url))
      if (String(url).endsWith('/quote')) {
        const b = JSON.parse(init.body)
        expect(b).toMatchObject({ from: 'bitcoin.btc', to: 'ethereum.eth', amount_in: '0.1' })
        return json({ from: 'bitcoin.btc', to: 'ethereum.eth', estimated_amount_out: '3.01234567', route: [] })
      }
      return json({}, 404)
    }
    const { quotes } = await engine.quoteAll({ from: BTC, to: ETH, amount: '0.1', slippageBps: 100 })
    const r = quotes.find((q) => q.route === 'rift')
    expect(r.expectedE8).toBe(301234567n)
    expect(seen.some((u) => u.includes('/api/rift/quote'))).toBe(true)

    // An answer without the fee that was asked for is never offered as a quote with a fee
    const fee = engine.parseFee({ bps: 30, address: ETH_ADDR })
    globalThis.fetch = async () => json({ from: 'bitcoin.btc', to: 'ethereum.eth', estimated_amount_out: '3.01234567', route: [] })
    const withFee = await engine.quoteAll({ from: BTC, to: ETH, amount: '0.1', slippageBps: 100, fee })
    expect(withFee.quotes.find((q) => q.route === 'rift')).toBeUndefined()
    expect(withFee.unavailable.find((u) => u.route === 'rift').reason).toMatch(/doesn't carry the integrator fee/)
  })

  it('refuses a RIFT quote that carries a fee MeritSwap did not ask for', async () => {
    globalThis.fetch = async () => json({ from: 'bitcoin.btc', to: 'ethereum.eth', estimated_amount_out: '3', integrator_fee_bps: 50, route: [] })
    const { quotes, unavailable } = await engine.quoteAll({ from: BTC, to: ETH, amount: '0.1', slippageBps: 100 })
    expect(quotes.find((q) => q.route === 'rift')).toBeUndefined()
    expect(unavailable.find((u) => u.route === 'rift').reason).toMatch(/fee/)
  })

  it('signs RIFT quotes, with a fee of at most 1%', async () => {
    const env = { API_SECRET: 'test-secret-value' }
    const ok = await apiv1.signQuote(env, { v: 1, r: 'rift', f: 'BTC.BTC', t: 'ETH.ETH', a: '0.1', s: 100, o: '301234567', x: Date.now() + 60_000 })
    expect((await apiv1.readQuote(env, ok)).r).toBe('rift')
    const withFee = await apiv1.signQuote(env, { v: 1, r: 'rift', f: 'BTC.BTC', t: 'ETH.ETH', a: '0.1', s: 100, o: '301234567', x: Date.now() + 60_000, fb: 101, fr: ETH_ADDR })
    await expect(apiv1.readQuote(env, withFee)).rejects.toThrow(/isn't valid/)
  })

  it('maps RIFT order states to API states', async () => {
    const id = '0f8fad5b-d9cb-469f-a165-70867728950e'
    const rec = { source: 'rift', id, from: BTC, to: ETH, dest: ETH_ADDR, amount: '0.1', expectedOut: 3, createdAt: Date.now() }
    const states = { delivered: 'completed', refunded: 'refunded', frozen: 'under_review', executing: 'processing' }
    for (const [riftState, apiState] of Object.entries(states)) {
      globalThis.fetch = async (url) => {
        expect(String(url)).toContain(`/api/rift/order/${id}`)
        return json({ id, status: riftState, deposit_tx: 'a'.repeat(64), payout_tx: riftState === 'delivered' ? '0x' + 'b'.repeat(64) : '', amount_out: '3.0' })
      }
      const st = await engine.swapStatus(rec)
      expect(st.state).toBe(apiState)
      expect(st.deposit_tx).toBe('a'.repeat(64))
    }
    globalThis.fetch = async () => json({ id, status: 'waiting' })
    expect((await engine.swapStatus(rec)).state).toBe('awaiting_deposit')
  })
})

describe('API responses for RIFT', () => {
  it('quote and swap responses say whether the rate is locked, and the docs list rift', async () => {
    const quoteSrc = await import('node:fs').then((fs) => fs.readFileSync(new URL('../functions/api/v1/quote.js', import.meta.url), 'utf8'))
    const swapsSrc = await import('node:fs').then((fs) => fs.readFileSync(new URL('../functions/api/v1/swaps/index.js', import.meta.url), 'utf8'))
    expect(quoteSrc).toMatch(/rate_locked: !UNLOCKED_RATE\.has\(r\.route\)/)
    expect(swapsSrc).toMatch(/rate_locked: !UNLOCKED_RATE\.has\(q\.r\)/)
    const { onRequestGet } = await import('../functions/api/v1/openapi.json.js')
    const doc = await (await onRequestGet({ request: new Request('https://meritswap.com/api/v1/openapi.json') })).json()
    const txt = JSON.stringify(doc)
    expect(txt).toContain('"rift"')
    expect(txt).toContain('under_review')
    expect(txt).toContain('rate_locked')
  })
})
