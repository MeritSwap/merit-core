// Layerswap's network list is about 3 MB. The browser asks only for the pair's two tokens, the proxy sends just the
// fields the route needs, and a malformed request never reaches Layerswap.
import { describe, test, expect, vi, beforeEach } from 'vitest'

const USDC_ETH = '0xa0b86991c6218b36c1d19d4a2e9eb0ce3606eb48', USDC_BASE = '0x833589fcd6edb6e08f4c7c32d4f71b54bda02913'
const FULL = { data: [
  { name: 'ETHEREUM_MAINNET', logo: 'x'.repeat(5000), nodes: [{ url: 'https://rpc' }], tokens: [
    { symbol: 'ETH', contract: null, decimals: 18, logo: 'y', price_in_usd: 3000 },
    { symbol: 'USDC', contract: '0xA0b86991c6218b36c1d19D4a2e9Eb0cE3606eB48', decimals: 6, logo: 'z' },
    { symbol: 'PEPE', contract: '0x6982508145454ce325ddbe47a25d4ec3d2311933', decimals: 18 }] },
  { name: 'BASE_MAINNET', tokens: [{ symbol: 'ETH', contract: null, decimals: 18 }, { symbol: 'USDC', contract: USDC_BASE, decimals: 6 }] },
  { name: 'STARKNET_MAINNET', tokens: [{ symbol: 'STRK', contract: '0x04718f5a0fc34cc1af16a1cdee98ffb20c31f5cd61d6ab07201858f4287c938d', decimals: 18 }] },
] }

async function proxy(qs) {
  const { onRequest } = await import('../functions/api/[[path]].js')
  const store = new Map()
  globalThis.caches = { default: { match: async (r) => store.get(r.url)?.clone(), put: async (r, res) => { store.set(r.url, res) } } }
  const seen = []
  vi.stubGlobal('fetch', vi.fn(async (u) => { seen.push(String(u)); return new Response(JSON.stringify(FULL), { status: 200, headers: { 'content-type': 'application/json' } }) }))
  const request = new Request(`https://meritswap.com/api/layerswap/api/v2/networks${qs}`, { headers: { 'cf-connecting-ip': `198.51.100.${Math.floor(Math.random() * 200)}` } })
  const waits = []
  const res = await onRequest({ request, env: { LAYERSWAP_API_KEY: 'k' }, params: { path: ['layerswap', 'api', 'v2', 'networks'] }, waitUntil: (p) => waits.push(p) })
  await Promise.all(waits)
  return { res, seen, store }
}
beforeEach(() => vi.unstubAllGlobals())

describe('Layerswap network list through the proxy', () => {
  test('only name and token symbol, contract and decimals are sent', async () => {
    const { res } = await proxy('')
    const j = await res.json()
    expect(JSON.stringify(j)).not.toMatch(/logo|nodes|price_in_usd/)
    expect(j.data[0]).toEqual({ name: 'ETHEREUM_MAINNET', tokens: [
      { symbol: 'ETH', contract: null, decimals: 18 },
      { symbol: 'USDC', contract: '0xA0b86991c6218b36c1d19D4a2e9Eb0cE3606eB48', decimals: 6 },
      { symbol: 'PEPE', contract: '0x6982508145454ce325ddbe47a25d4ec3d2311933', decimals: 18 }] })
  })
  test('a pair gets only its two tokens, and the filter is not sent upstream', async () => {
    const { res, seen } = await proxy(`?only=${encodeURIComponent(`BASE_MAINNET~${USDC_BASE},ETHEREUM_MAINNET~native.ETH`)}`)
    const j = await res.json()
    expect(j.data).toEqual([
      { name: 'ETHEREUM_MAINNET', tokens: [{ symbol: 'ETH', contract: null, decimals: 18 }] },
      { name: 'BASE_MAINNET', tokens: [{ symbol: 'USDC', contract: USDC_BASE, decimals: 6 }] }])
    expect(seen.every((u) => !u.includes('only'))).toBe(true)
  })
  test('a token is matched by contract regardless of letter case', async () => {
    const { res } = await proxy(`?only=ETHEREUM_MAINNET~${USDC_ETH}`)
    expect((await res.json()).data[0].tokens.map((t) => t.symbol)).toEqual(['USDC'])
  })
  test('a malformed filter is refused before Layerswap is asked', async () => {
    for (const bad of ['ETHEREUM_MAINNET~../x', 'a~b', `${'X~native.ETH,'.repeat(5)}X~native.ETH`, 'ETHEREUM_MAINNET~0xZZ']) {
      const { res, seen } = await proxy(`?only=${encodeURIComponent(bad)}`)
      expect(res.status).toBe(400)
      expect(seen).toEqual([])
    }
  })
})

describe('Layerswap in the browser', () => {
  test('a pair asks for its own two tokens only', async () => {
    vi.resetModules()
    const { layerswapPair } = await import('../src/lib/layerswap.js')
    const seen = []
    vi.stubGlobal('fetch', async (u) => {
      seen.push(String(u))
      const j = String(u).includes('networks') ? { data: [{ name: 'ETHEREUM_MAINNET', tokens: [{ symbol: 'ETH', decimals: 18 }] }, { name: 'BASE_MAINNET', tokens: [{ symbol: 'ETH', decimals: 18 }] }] }
        : { data: [{ name: 'BASE_MAINNET', tokens: [{ symbol: 'ETH' }] }] }
      return { ok: true, status: 200, json: async () => j }
    })
    const p = await layerswapPair({ chain: 'ETH', symbol: 'ETH' }, { chain: 'BASE', symbol: 'ETH' })
    expect(p).toMatchObject({ f: { network: 'ETHEREUM_MAINNET' }, t: { network: 'BASE_MAINNET' } })
    const net = seen.find((u) => u.includes('networks'))
    expect(decodeURIComponent(net)).toContain('only=BASE_MAINNET~native.ETH,ETHEREUM_MAINNET~native.ETH')
  })
  test('a chain Layerswap is not used for asks nothing', async () => {
    vi.resetModules()
    const { layerswapPair } = await import('../src/lib/layerswap.js')
    const seen = []
    vi.stubGlobal('fetch', async (u) => { seen.push(String(u)); return { ok: true, status: 200, json: async () => ({ data: [] }) } })
    await expect(layerswapPair({ chain: 'BTC', symbol: 'BTC' }, { chain: 'XMR', symbol: 'XMR' })).resolves.toBe(null)
    expect(seen).toEqual([])
  })
})
