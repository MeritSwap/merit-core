// Chainflip in the public API (/api/v1): prices and channels without the SDK, the same channel check as the site
// (fail closed), a refund address, and API states for its swaps.
import { describe, it, expect, beforeAll, afterEach } from 'vitest'

const engine = await import('../src/lib/engine.js')
const cf = await import('../src/lib/chainflipapi.js')
const { cfBrokerProblem } = await import('../functions/api/[[path]].js')

const A = (id, address = '') => ({ id, chain: id.split('.')[0], symbol: id.split('.')[1].split('-')[0], address, priceUSD: 1, depthUSD: 1e8 })
const BTC = A('BTC.BTC'), ETH = A('ETH.ETH'), DOGE = A('DOGE.DOGE')
const USDC = A('ETH.USDC-0XA0B86991C6218B36C1D19D4A2E9EB0CE3606EB48', '0XA0B86991C6218B36C1D19D4A2E9EB0CE3606EB48')
const FAKE = A('ETH.USDC-0X1111111111111111111111111111111111111111', '0X1111111111111111111111111111111111111111')
const BTC_ADDR = 'bc1qar0srrr7xfkvy5l643lydnw9re59gtzzwf5mdq'
const DEPOSIT = 'bc1qw508d6qejxtdg4y5r3zarvary0c5xw7kv8f3t4'
const ETH_ADDR = '0x52908400098527886E0F7030069857D2E4169EE7'
const EVIL = '0x000000000000000000000000000000000000dEaD'
const ID = '14500000-Bitcoin-42'
const realFetch = globalThis.fetch
const json = (body, status = 200) => new Response(JSON.stringify(body), { status, headers: { 'content-type': 'application/json' } })

const quote = (over = {}) => ({
  egressAmount: '3105930891511815532', estimatedPrice: '31.06013929069278359134', type: 'REGULAR', estimatedDurationSeconds: 1014.4,
  srcAsset: { chain: 'Bitcoin', asset: 'BTC' }, destAsset: { chain: 'Ethereum', asset: 'ETH' }, depositAmount: '10000000',
  recommendedRetryDurationMinutes: 30, recommendedLivePriceSlippageTolerancePercent: 1, ...over,
})
const channel = (over = {}) => ({
  state: 'WAITING', srcAsset: 'BTC', srcChain: 'Bitcoin', destAsset: 'ETH', destChain: 'Ethereum', destAddress: ETH_ADDR,
  depositChannel: { id: ID, depositAddress: DEPOSIT, estimatedExpiryTime: Date.now() + 86400_000 },
  fillOrKillParams: { refundAddress: BTC_ADDR, minPrice: '30.749' }, ...over,
})
function stub({ quotes = [quote()], broker = { address: DEPOSIT, issued_block: 14500000, channel_id: 42, source_chain_expiry_block: 1, channel_opening_fee: '0x0' }, status = channel() } = {}) {
  const calls = []
  globalThis.fetch = async (url, init) => {
    const u = String(url)
    calls.push({ u, body: init?.body })
    if (u.startsWith('/api/cf/v2/quote')) return Array.isArray(quotes) ? json(quotes) : json(quotes, 400)
    if (u === '/api/cfbroker') return json([{ jsonrpc: '2.0', id: '1', ...(broker ? { result: broker } : { error: { code: -1, message: 'x' } }) }])
    if (u.startsWith('/api/cf/v2/swaps/')) return status ? json(status) : json({ message: 'resource not found' }, 404)
    return json({}, 404)
  }
  return calls
}
const q0 = async () => cf.cfApiQuote({ from: BTC, to: ETH, amount: '0.1' })
const open = async () => cf.cfApiOpenChannel({ quote: await q0(), destAddress: ETH_ADDR, refundAddress: BTC_ADDR, slippageBps: 100 }, { tries: 2, wait: 1 })

beforeAll(() => {
  engine.useMetaSource(async () => ({ pieces: { thor: [BTC, ETH, DOGE, USDC, FAKE], maya: [], memoless: [], near: null, relay: null, bob: null, layerswap: null } }))
})
afterEach(() => { globalThis.fetch = realFetch })

describe('Chainflip as an API route', () => {
  it('is listed, needs a refund address and gives no fee quote without an account', async () => {
    expect(engine.API_ROUTES).toContain('chainflip')
    expect(() => engine.checkSwapInput({ route: 'chainflip', from: BTC, to: ETH, destination: ETH_ADDR })).toThrow(/refund_address/)
    stub()
    const r = await engine.quoteAll({ from: BTC, to: ETH, amount: '0.1', slippageBps: 100, fee: engine.parseFee({ bps: 30, address: ETH_ADDR }) })
    expect(r.quotes.find((q) => q.route === 'chainflip')).toBeUndefined()
    expect(r.unavailable.find((u) => u.route === 'chainflip').reason).toMatch(/account list is unavailable/)
  })
  it('carries only its own coins, by contract', async () => {
    expect(await engine.routesFor(BTC, ETH)).toContain('chainflip')
    expect(await engine.routesFor(BTC, USDC)).toContain('chainflip')
    expect(await engine.routesFor(BTC, DOGE)).not.toContain('chainflip')
    expect(await engine.routesFor(BTC, FAKE)).not.toContain('chainflip')
  })
  it('prices a pair with the broker fee included, best channel quote first', async () => {
    const calls = stub({ quotes: [quote(), quote({ egressAmount: '9105930891511815532', isVaultSwap: true }), quote({ egressAmount: '9105930891511815532', destAsset: { chain: 'Ethereum', asset: 'USDC' } }), quote({ egressAmount: '3205930891511815532' })] })
    const { quotes } = await engine.quoteAll({ from: BTC, to: ETH, amount: '0.1', slippageBps: 100 })
    const r = quotes.find((q) => q.route === 'chainflip')
    expect(r.expectedE8).toBe(320593089n)
    expect(r.seconds).toBe(1014)
    expect(calls.find((c) => c.u.startsWith('/api/cf/')).u).toContain('brokerCommissionBps=5')
  })
  it('names the minimum, rounded up', async () => {
    stub({ quotes: { message: 'expected amount is below minimum swap amount (40000)' } })
    const { unavailable } = await engine.quoteAll({ from: BTC, to: ETH, amount: '0.0001', slippageBps: 100 })
    expect(unavailable.find((u) => u.route === 'chainflip').reason).toMatch(/minimum of 0\.0004 BTC/)
  })
  it('computes the enforced minimum price exactly', () => {
    expect(cf.minPriceX128('1', 0, 6, 6)).toBe(2n ** 128n)
    expect(cf.minPriceX128('2.5', 100, 8, 18)).toBe((2n ** 128n * 10n ** 10n * 2475n) / 1000n)
    expect(() => cf.minPriceX128('1e5', 100, 8, 18)).toThrow()
    expect(() => cf.minPriceX128('0', 100, 8, 18)).toThrow()
  })
})

describe('Opening a Chainflip channel', () => {
  it('asks the broker for exactly this swap, with no fee, and the proxy lets it through', async () => {
    const calls = stub()
    const ch = await open()
    expect(ch).toMatchObject({ id: ID, address: DEPOSIT, amount: '0.1' })
    expect(ch.expiresAt).toBeLessThanOrEqual(Date.now() + 30 * 60_000)
    const body = calls.find((c) => c.u === '/api/cfbroker').body
    const [m] = JSON.parse(body)
    expect(m.params.slice(0, 7)).toEqual([{ chain: 'Bitcoin', asset: 'BTC' }, { chain: 'Ethereum', asset: 'ETH' }, ETH_ADDR, 0, null, null, null])
    expect(m.params[7]).toMatchObject({ retry_duration: 300, refund_address: BTC_ADDR, max_oracle_price_slippage: 100 })
    expect(cfBrokerProblem('POST', new TextEncoder().encode(body))).toBe('')
  })
  it('opens through the engine with every shared check', async () => {
    stub()
    const args = { route: 'chainflip', from: BTC, to: ETH, amount: '0.1', slippageBps: 100, destination: ETH_ADDR, refundAddress: BTC_ADDR }
    const ch = await engine.openSwap({ ...args, expectedE8: 310593089n })
    expect(engine.depositOf(ch)).toMatchObject({ address: DEPOSIT, amount: '0.1', memo: null, exact_amount_required: false })
    // The price fell more than the slippage since the signed quote: nothing is opened
    const calls = stub()
    await expect(engine.openSwap({ ...args, expectedE8: 330000000n })).rejects.toMatchObject({ code: 'price_moved' })
    expect(calls.some((c) => c.u === '/api/cfbroker')).toBe(false)
  })
  const bad = [
    ['the channel cannot be read back', { status: null }, /couldn't confirm/],
    ['another recipient', { status: channel({ destAddress: EVIL }) }, /recipient/],
    ['another refund address', { status: channel({ fillOrKillParams: { refundAddress: DEPOSIT, minPrice: '30.749' } }) }, /refund address/],
    ['another deposit address', { status: channel({ depositChannel: { depositAddress: BTC_ADDR } }) }, /deposit address/],
    ['another coin', { status: channel({ destAsset: 'USDC' }) }, /different coins/],
    ['weaker price protection', { status: channel({ fillOrKillParams: { refundAddress: BTC_ADDR, minPrice: '20' } }) }, /price protection/],
    ['a broker error', { broker: null }, /couldn't open/],
    ['a broker answer without an address', { broker: { issued_block: 1, channel_id: 1 } }, /deposit address/],
  ]
  for (const [name, s, re] of bad) it(`returns nothing for ${name}`, async () => { stub(s); await expect(open()).rejects.toThrow(re) })
})

describe('Chainflip status when the swap service refuses a request', () => {
  const rec = { source: 'chainflip', id: ID, from: BTC, to: ETH, dest: ETH_ADDR, amount: '0.1' }
  const refuse = (times) => { let n = 0; globalThis.fetch = async () => (n++ < times ? json({ message: 'Too many requests' }, 429) : json(channel({ state: 'SWAPPING' }))) }
  it('asks again', async () => { refuse(2); expect((await engine.swapStatus({ ...rec, createdAt: Date.now() - 60_000 })).state).toBe('processing') })
  it('says so if it keeps refusing, except right after opening', async () => {
    refuse(99); await expect(engine.swapStatus({ ...rec, createdAt: Date.now() - 60_000 })).rejects.toMatchObject({ status: 503 })
    refuse(99); expect((await engine.swapStatus({ ...rec, createdAt: Date.now() })).state).toBe('awaiting_deposit')
  })
})

describe('Chainflip status', () => {
  const rec = { source: 'chainflip', id: ID, from: BTC, to: ETH, dest: ETH_ADDR, amount: '0.1', createdAt: Date.now(), expiresAt: Date.now() + 1e6 }
  const eg = (amount) => ({ amount, txRef: '0xout' })
  const cases = [
    ['no deposit yet', channel(), 'awaiting_deposit'],
    ['swapping', channel({ state: 'SWAPPING', deposit: { txRef: 'in' } }), 'processing'],
    ['paid', channel({ state: 'COMPLETED', deposit: { txRef: 'in' }, swapEgress: eg('3100000000000000000') }), 'completed'],
    ['refunded', channel({ state: 'COMPLETED', deposit: { txRef: 'in' }, refundEgress: eg('9990000') }), 'refunded'],
    ['refund on its way', channel({ state: 'SENDING', deposit: { txRef: 'in' }, refundEgress: { amount: '9990000' } }), 'refunding'],
    ['someone else\'s channel', channel({ state: 'COMPLETED', destAddress: EVIL, swapEgress: eg('1') }), 'awaiting_deposit'],
  ]
  for (const [name, status, want] of cases) it(name, async () => {
    stub({ status })
    const st = await engine.swapStatus(rec)
    expect(st.state).toBe(want)
    if (want === 'completed') expect(st).toMatchObject({ amount_out: '3.1', payout_tx: '0xout', deposit_tx: 'in' })
  })
})
