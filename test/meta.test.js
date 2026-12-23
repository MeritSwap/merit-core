// Route metadata snapshot: a quote must be answerable from the stored lists alone, without fetching them again
// (Cloudflare caps the requests one invocation can make), and refreshing must stay in Merit's hands.
import { describe, it, expect, vi, beforeEach } from 'vitest'
import { universe, useMetaSource, collectMeta, routesFor } from '../src/lib/engine.js'
import { validRefreshToken, refreshToken } from '../functions/_shared/meta.js'

const ZERO = '0x0000000000000000000000000000000000000000'
const PIECES = {
  thor: [
    { id: 'BTC.BTC', chain: 'BTC', symbol: 'BTC', address: null, priceUSD: 90000, depthUSD: 5e7 },
    { id: 'ETH.ETH', chain: 'ETH', symbol: 'ETH', address: null, priceUSD: 3000, depthUSD: 3e7 },
    { id: 'THOR.RUNE', chain: 'THOR', symbol: 'RUNE', address: null, priceUSD: 1, depthUSD: null },
  ],
  maya: [],
  memoless: [{ id: 'BTC.BTC' }],
  near: [
    { blockchain: 'btc', symbol: 'BTC', contractAddress: null, assetId: 'nep141:btc.omft.near', decimals: 8, price: 90000 },
    { blockchain: 'eth', symbol: 'ETH', contractAddress: null, assetId: 'nep141:eth.omft.near', decimals: 18, price: 3000 },
  ],
  relay: {
    byId: { 1: { id: 1, currency: { address: ZERO } }, 8253038: { id: 8253038, currency: { address: 'bc1qqqqqqqqqqqqqqqqqqqqqqqqqqqqqqqqqqqqqqqqqq' } } },
    cur: {
      1: { all: [{ address: ZERO, symbol: 'ETH', decimals: 18 }], dep: [{ address: ZERO, symbol: 'ETH', decimals: 18 }] },
      8253038: { all: [{ address: 'bc1qqqqqqqqqqqqqqqqqqqqqqqqqqqqqqqqqqqqqqqqqq', symbol: 'BTC', decimals: 8 }], dep: [{ address: 'bc1qqqqqqqqqqqqqqqqqqqqqqqqqqqqqqqqqqqqqqqqqq', symbol: 'BTC', decimals: 8 }] },
    },
  },
  bob: [`ETH|${ZERO}`],
  layerswap: [{ name: 'BITCOIN_MAINNET', tokens: [{ symbol: 'BTC', contract: null, decimals: 8 }] }],
}

describe('universe from a snapshot', () => {
  let calls
  beforeEach(() => {
    calls = 0
    globalThis.fetch = vi.fn(async () => { calls++; throw new Error('no network in this test') })
  })
  it('knows every route without fetching anything', async () => {
    useMetaSource(async () => ({ t: Date.now(), pieces: PIECES, failed: [] }))
    const u = await universe()
    const btc = u.byId.get('BTC.BTC'), eth = u.byId.get('ETH.ETH')
    expect(btc.send).toEqual(['thorchain', 'near', 'relay', 'bob', 'layerswap', 'rift', 'chainflip'])
    expect(eth.receive).toEqual(['thorchain', 'near', 'relay', 'bob', 'rift', 'chainflip'])
    expect(u.byId.get('THOR.RUNE').depthUSD).toBe(Infinity)
    expect(await routesFor(btc, eth)).toEqual(['thorchain', 'near', 'relay', 'bob', 'rift', 'chainflip'])
    expect(calls).toBe(0)
  })
  it('leaves out a route whose list is missing', async () => {
    useMetaSource(async () => ({ t: Date.now(), pieces: { ...PIECES, relay: null, bob: null }, failed: ['relay', 'bob'] }))
    const u = await universe()
    expect(u.byId.get('BTC.BTC').send).toEqual(['thorchain', 'near', 'layerswap', 'rift', 'chainflip'])
  })
})

describe('collecting the lists', () => {
  it('keeps the previous copy of a list that fails and names it', async () => {
    globalThis.fetch = vi.fn(async () => { throw new Error('down') })
    await expect(collectMeta(null)).rejects.toThrow(/THORChain/)
  })
})

describe('refresh token', () => {
  const env = { API_SECRET: 'k' }
  it('accepts its own token for a minute', async () => {
    expect(await validRefreshToken(env, await refreshToken(env))).toBe(true)
  })
  it('rejects other keys, old tokens, junk and a missing secret', async () => {
    expect(await validRefreshToken({ API_SECRET: 'other' }, await refreshToken(env))).toBe(false)
    const [, sig] = (await refreshToken(env)).split('.')
    expect(await validRefreshToken(env, `${Date.now() - 120_000}.${sig}`)).toBe(false)
    expect(await validRefreshToken(env, 'x')).toBe(false)
    expect(await validRefreshToken({}, await refreshToken(env))).toBe(false)
  })
})
