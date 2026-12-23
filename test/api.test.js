// Public API (/api/v1): input checks, signed quotes and the request handlers.
// Route calls are replaced with fakes; everything else (signing, validation, tracking records) is the real code.
import { describe, it, expect, vi, beforeAll, beforeEach } from 'vitest'

const BTC = { id: 'BTC.BTC', chain: 'BTC', symbol: 'BTC', send: ['thorchain', 'near'], receive: ['thorchain', 'near'] }
const ETH = { id: 'ETH.ETH', chain: 'ETH', symbol: 'ETH', send: ['thorchain', 'near'], receive: ['thorchain', 'near'] }
const ZEC = { id: 'ZEC.ZEC', chain: 'ZEC', symbol: 'ZEC', send: ['near'], receive: ['near', 'thorchain'] }
const ASSETS = { 'BTC.BTC': BTC, 'ETH.ETH': ETH, 'ZEC.ZEC': ZEC }

const fakes = vi.hoisted(() => ({ quoteAll: null, openSwap: null, swapStatus: null }))
vi.mock('../src/lib/engine.js', async (orig) => {
  const real = await orig()
  return {
    ...real,
    findAsset: async (id, field) => {
      const v = String(id ?? '').trim().toUpperCase()
      if (!ASSETS[v]) throw new real.ApiError(400, 'unknown_asset', `${field} ${v} isn't supported.`)
      return ASSETS[v]
    },
    listAssets: async () => Object.values(ASSETS),
    quoteAll: (...a) => fakes.quoteAll(...a),
    openSwap: (...a) => fakes.openSwap(...a),
    swapStatus: (...a) => fakes.swapStatus(...a),
  }
})
// The emergency switch: nothing paused
vi.mock('../functions/api/status.js', () => ({ onRequestGet: async () => new Response(JSON.stringify({ paused: false, sources: [] })) }))

const engine = await import('../src/lib/engine.js')
const apiv1 = await import('../functions/_shared/apiv1.js')
const quoteH = await import('../functions/api/v1/quote.js')
const swapsH = await import('../functions/api/v1/swaps/index.js')
const statusH = await import('../functions/api/v1/swaps/[id].js')
const openapi = await import('../functions/api/v1/openapi.json.js')

const BTC_ADDR = 'bc1qar0srrr7xfkvy5l643lydnw9re59gtzzwf5mdq'
const ETH_ADDR = '0x52908400098527886E0F7030069857D2E4169EE7'

// In-memory stand-ins for Cloudflare KV and the edge cache
function kv() {
  const m = new Map()
  return { get: async (k, t) => (m.has(k) ? (t === 'json' ? JSON.parse(m.get(k)) : m.get(k)) : null), put: async (k, v) => { m.set(k, v) }, list: async () => ({ keys: [], list_complete: true }), delete: async (k) => { m.delete(k) }, _m: m }
}
beforeAll(() => {
  const store = new Map()
  globalThis.caches = { default: { match: async (r) => store.get(r.url)?.clone(), put: async (r, res) => { store.set(r.url, res) } } }
})

let ipN = 0
const freshIp = () => `198.51.100.${++ipN % 250}` + `-${ipN}`
const env = () => ({ API_SECRET: 'test-secret-value', ERRLOG: kv() })
const get = (path, ip = freshIp(), cf) => Object.assign(new Request('https://meritswap.com' + path, { headers: { 'cf-connecting-ip': ip } }), cf ? { cf } : {})
const post = (path, body, ip = freshIp()) => new Request('https://meritswap.com' + path, { method: 'POST', headers: { 'content-type': 'application/json', 'cf-connecting-ip': ip }, body: typeof body === 'string' ? body : JSON.stringify(body) })

describe('amounts', () => {
  it('converts decimals without floats', () => {
    expect(engine.toE8('0.1')).toBe(10_000_000n)
    expect(engine.toE8('1.123456789')).toBe(112_345_678n)
    expect(engine.fromE8(10_000_000n)).toBe('0.1')
    expect(engine.fromE8('123456789012')).toBe('1234.56789012')
    expect(engine.minE8(100_000_000n, 100)).toBe(99_000_000n)
  })
  it('accepts only plain positive decimals', () => {
    expect(engine.parseAmount('0.5')).toBe('0.5')
    for (const bad of ['', '0', '0.0', '-1', '1e5', '01', '1.', ' ', 'abc', '0x10', '1234567890123'])
      expect(() => engine.parseAmount(bad)).toThrow(/amount/)
  })
  it('limits slippage', () => {
    expect(engine.parseSlippage(undefined)).toBe(100)
    expect(engine.parseSlippage('50')).toBe(50)
    for (const bad of ['5', '501', '1.5', 'x']) expect(() => engine.parseSlippage(bad)).toThrow(/slippage_bps/)
  })
})

describe('swap input checks', () => {
  const base = { from: BTC, to: ETH, destination: ETH_ADDR }
  it('rejects a refund address on THORChain and requires one elsewhere', () => {
    expect(() => engine.checkSwapInput({ ...base, route: 'thorchain', refundAddress: BTC_ADDR })).toThrow(/THORChain refunds/)
    expect(engine.checkSwapInput({ ...base, route: 'thorchain' }).dest).toBe(ETH_ADDR)
    expect(() => engine.checkSwapInput({ ...base, route: 'near' })).toThrow(/refund_address/)
    expect(engine.checkSwapInput({ ...base, route: 'near', refundAddress: BTC_ADDR }).refund).toBe(BTC_ADDR)
  })
  it('rejects bad addresses and unknown routes', () => {
    expect(() => engine.checkSwapInput({ ...base, route: 'thorchain', destination: BTC_ADDR })).toThrow(/destination/)
    expect(() => engine.checkSwapInput({ ...base, route: 'near', refundAddress: ETH_ADDR })).toThrow(/refund_address/)
    expect(() => engine.checkSwapInput({ ...base, route: 'houdini', refundAddress: BTC_ADDR })).toThrow(/route/)
    expect(() => engine.checkSwapInput({ ...base, route: 'thorchain', destination: 'x'.repeat(300) })).toThrow(/destination/)
  })
})

describe('signed quotes', () => {
  const e = { API_SECRET: 's1' }
  const payload = () => ({ v: 1, r: 'near', f: 'BTC.BTC', t: 'ETH.ETH', a: '0.1', s: 100, o: '300000000', x: Date.now() + 60_000 })
  it('round-trips', async () => {
    const id = await apiv1.signQuote(e, payload())
    expect((await apiv1.readQuote(e, id)).o).toBe('300000000')
  })
  it('rejects a changed payload, a changed signature or another key', async () => {
    const id = await apiv1.signQuote(e, payload())
    const [body, sig] = id.split('.')
    const forged = Buffer.from(JSON.stringify({ ...payload(), o: '900000000' })).toString('base64url')
    await expect(apiv1.readQuote(e, `${forged}.${sig}`)).rejects.toMatchObject({ status: 400, code: 'invalid_quote_id' })
    // Any change to the signature fails, including a different spelling of the same bytes in the last character
    const flip = (c) => (c === 'A' ? 'Q' : 'A')
    await expect(apiv1.readQuote(e, `${body}.${flip(sig[0])}${sig.slice(1)}`)).rejects.toMatchObject({ code: 'invalid_quote_id' })
    const last = sig.at(-1)
    const alias = 'ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789-_'['ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789-_'.indexOf(last) ^ 1]
    await expect(apiv1.readQuote(e, `${body}.${sig.slice(0, -1)}${alias}`)).rejects.toMatchObject({ code: 'invalid_quote_id' })
    await expect(apiv1.readQuote({ API_SECRET: 's2' }, id)).rejects.toMatchObject({ code: 'invalid_quote_id' })
    await expect(apiv1.readQuote(e, 'nope')).rejects.toMatchObject({ code: 'invalid_quote_id' })
  })
  it('rejects a correctly signed quote with values the API never issues', async () => {
    for (const bad of [{ s: 9999 }, { r: 'houdini' }, { a: '-1' }, { o: '0' }, { o: 'abc' }, { a: 1 }]) {
      const id = await apiv1.signQuote(e, { ...payload(), ...bad })
      await expect(apiv1.readQuote(e, id)).rejects.toMatchObject({ code: 'invalid_quote_id' })
    }
  })
  it('expires', async () => {
    const id = await apiv1.signQuote(e, { ...payload(), x: Date.now() - 1 })
    await expect(apiv1.readQuote(e, id)).rejects.toMatchObject({ status: 410, code: 'quote_expired' })
  })
  it('refuses to work without a secret', async () => {
    expect(apiv1.canSign({})).toBe(false)
    const id = await apiv1.signQuote(e, payload())
    await expect(apiv1.readQuote({}, id)).rejects.toMatchObject({ status: 503 })
  })
})

describe('GET /api/v1/quote', () => {
  beforeEach(() => {
    fakes.quoteAll = async ({ pause }) => ({
      quotes: [{ route: 'near', expectedE8: 300_000_000n, seconds: 60 }, ...(pause.sources.includes('bob') ? [] : [{ route: 'bob', expectedE8: 290_000_000n, seconds: 900 }])],
      unavailable: [{ route: 'thorchain', reason: 'Below this route\'s minimum.' }],
    })
  })
  it('returns signed quotes with the minimum payout', async () => {
    const r = await quoteH.onRequestGet({ request: get('/api/v1/quote?from=btc.btc&to=ETH.ETH&amount=0.1&slippage_bps=200'), env: env() })
    expect(r.status).toBe(200)
    expect(r.headers.get('access-control-allow-origin')).toBe('*')
    const j = await r.json()
    expect(j.quotes[0]).toMatchObject({ route: 'near', amount_out: '3', min_amount_out: '2.94', route_name: 'NEAR Intents' })
    expect(j.quotes[0].quote_id).toMatch(/^[\w-]+\.[\w-]{43}$/)
    expect(j.merit_fee_bps).toBe(0)
    expect(j.unavailable).toHaveLength(1)
  })
  it('marks RIFT quotes as not rate-locked', async () => {
    fakes.quoteAll = async () => ({ quotes: [{ route: 'rift', expectedE8: 301_000_000n, seconds: 1800 }, { route: 'near', expectedE8: 300_000_000n, seconds: 60 }], unavailable: [] })
    const j = await (await quoteH.onRequestGet({ request: get('/api/v1/quote?from=BTC.BTC&to=ETH.ETH&amount=0.1'), env: env() })).json()
    expect(j.quotes[0]).toMatchObject({ route: 'rift', route_name: 'RIFT', amount_out: '3.01', rate_locked: false })
    expect(j.quotes[1]).toMatchObject({ route: 'near', rate_locked: true })
  })
  it('passes BOB as paused for a blocked region', async () => {
    let seen
    fakes.quoteAll = async ({ pause }) => { seen = pause; return { quotes: [], unavailable: [] } }
    await quoteH.onRequestGet({ request: get('/api/v1/quote?from=BTC.BTC&to=ETH.ETH&amount=0.1', freshIp(), { country: 'US' }), env: env() })
    expect(seen.sources).toContain('bob')
    await quoteH.onRequestGet({ request: get('/api/v1/quote?from=BTC.BTC&to=ETH.ETH&amount=0.1', freshIp(), { country: 'DE' }), env: env() })
    expect(seen.sources).not.toContain('bob')
  })
  it('explains bad input', async () => {
    const cases = [['from=BTC.BTC&to=ETH.ETH&amount=-1', 'invalid_amount'], ['from=FOO.BAR&to=ETH.ETH&amount=1', 'unknown_asset'], ['from=BTC.BTC&to=ETH.ETH&amount=1&slippage_bps=9000', 'invalid_slippage']]
    for (const [qs, code] of cases) {
      const r = await quoteH.onRequestGet({ request: get('/api/v1/quote?' + qs), env: env() })
      expect(r.status).toBe(400)
      expect((await r.json()).error.code).toBe(code)
    }
  })
  it('hides internal errors', async () => {
    vi.spyOn(console, 'error').mockImplementationOnce(() => {})
    fakes.quoteAll = async () => { throw new Error('upstream key abc123 rejected') }
    const r = await quoteH.onRequestGet({ request: get('/api/v1/quote?from=BTC.BTC&to=ETH.ETH&amount=0.1'), env: env() })
    expect(r.status).toBe(500)
    expect(JSON.stringify(await r.json())).not.toContain('abc123')
  })
  it('limits requests per IP', async () => {
    const ip = freshIp()
    let last
    for (let i = 0; i < 31; i++) last = await quoteH.onRequestGet({ request: get('/api/v1/quote?from=BTC.BTC&to=ETH.ETH&amount=0.1', ip), env: env() })
    expect(last.status).toBe(429)
    expect(last.headers.get('retry-after')).toBe('60')
    expect((await last.json()).error.retry_after_seconds).toBe(60)
  })
})

describe('POST /api/v1/swaps and GET /api/v1/swaps/{id}', () => {
  const quoteId = async (e, over = {}) => apiv1.signQuote(e, { v: 1, r: 'near', f: 'BTC.BTC', t: 'ETH.ETH', a: '0.1', s: 100, o: '300000000', x: Date.now() + 60_000, ...over })
  beforeEach(() => {
    fakes.openSwap = async (a) => ({
      address: 'bc1qdeposit0000000000000000000000000000000', amount: a.amount, memo: null, expiresAt: Date.now() + 3600_000,
      expectedOut: 2.995, source: a.route, from: a.from, to: a.to, dest: a.destination, refundAddr: a.refundAddress || '',
    })
    fakes.swapStatus = async () => ({ state: 'awaiting_deposit', deposit_tx: null, payout_tx: null, amount_out: null, explorer: null })
  })

  it('opens a swap, records it and reports its status', async () => {
    const e = env()
    const r = await swapsH.onRequestPost({ request: post('/api/v1/swaps', { quote_id: await quoteId(e), destination: ETH_ADDR, refund_address: BTC_ADDR }), env: e })
    expect(r.status).toBe(201)
    const j = await r.json()
    expect(j).toMatchObject({ route: 'near', from: 'BTC.BTC', to: 'ETH.ETH', amount_out: '2.995', min_amount_out: '2.97', destination: ETH_ADDR, refund_address: BTC_ADDR })
    expect(j.deposit).toMatchObject({ amount: '0.1', asset: 'BTC.BTC', exact_amount_required: false })
    expect(j.swap_id).toMatch(/^[0-9A-Za-z]{16,24}$/)
    expect(j.track_url).toBe(`https://meritswap.com/tx/${j.swap_id}`)

    const s = await statusH.onRequestGet({ request: get(`/api/v1/swaps/${j.swap_id}`), env: e, params: { id: j.swap_id } })
    expect(s.status).toBe(200)
    expect(await s.json()).toMatchObject({ swap_id: j.swap_id, route: 'near', state: 'awaiting_deposit', amount_in: '0.1' })
  })
  it('opens a RIFT swap with a refund address and tracks it by its order id', async () => {
    const e = env()
    const orderId = '0f8fad5b-d9cb-469f-a165-70867728950e'
    fakes.openSwap = async (a) => ({
      id: orderId, address: 'bc1qdeposit0000000000000000000000000000000', amount: a.amount, expiresAt: Date.now() + 1800_000, createdAt: Date.now(),
      expectedOut: 3.005, source: a.route, from: a.from, to: a.to, dest: a.destination, refundAddr: a.refundAddress,
    })
    let asked = null
    fakes.swapStatus = async (o) => { asked = o; return { state: 'under_review', deposit_tx: null, payout_tx: null, amount_out: null, explorer: null } }
    const noRefund = await swapsH.onRequestPost({ request: post('/api/v1/swaps', { quote_id: await quoteId(e, { r: 'rift' }), destination: ETH_ADDR }), env: e })
    expect(noRefund.status).toBe(400)
    expect((await noRefund.json()).error.code).toBe('invalid_refund_address')
    const r = await swapsH.onRequestPost({ request: post('/api/v1/swaps', { quote_id: await quoteId(e, { r: 'rift' }), destination: ETH_ADDR, refund_address: BTC_ADDR }), env: e })
    expect(r.status).toBe(201)
    const j = await r.json()
    expect(j).toMatchObject({ route: 'rift', route_name: 'RIFT', rate_locked: false, amount_out: '3.005', min_amount_out: '2.97', refund_address: BTC_ADDR })
    const s = await statusH.onRequestGet({ request: get(`/api/v1/swaps/${j.swap_id}`), env: e, params: { id: j.swap_id } })
    expect(await s.json()).toMatchObject({ route: 'rift', route_name: 'RIFT', state: 'under_review' })
    expect(asked).toMatchObject({ source: 'rift', id: orderId, dest: ETH_ADDR })
  })
  it('uses the signed amount, never one from the body', async () => {
    const e = env()
    let used
    const open = fakes.openSwap
    fakes.openSwap = async (a) => { used = a; return open(a) }
    await swapsH.onRequestPost({ request: post('/api/v1/swaps', { quote_id: await quoteId(e), amount: '50', destination: ETH_ADDR, refund_address: BTC_ADDR }), env: e })
    expect(used.amount).toBe('0.1')
    expect(used.expectedE8).toBe(300_000_000n)
  })
  it('checks addresses before opening anything', async () => {
    const e = env()
    fakes.openSwap = vi.fn()
    const cases = [
      [{ destination: ETH_ADDR }, 'invalid_refund_address'],
      [{ destination: BTC_ADDR, refund_address: BTC_ADDR }, 'invalid_destination'],
    ]
    for (const [body, code] of cases) {
      const r = await swapsH.onRequestPost({ request: post('/api/v1/swaps', { quote_id: await quoteId(e), ...body }), env: e })
      expect((await r.json()).error.code).toBe(code)
    }
    const t = await swapsH.onRequestPost({ request: post('/api/v1/swaps', { quote_id: await quoteId(e, { r: 'thorchain' }), destination: ETH_ADDR, refund_address: BTC_ADDR }), env: e })
    expect((await t.json()).error.code).toBe('refund_not_supported')
    const z = await swapsH.onRequestPost({ request: post('/api/v1/swaps', { quote_id: await quoteId(e, { r: 'thorchain', f: 'BTC.BTC', t: 'ZEC.ZEC' }), destination: 'u1' + 'q'.repeat(100) }), env: e })
    expect([400]).toContain(z.status)
    expect(fakes.openSwap).not.toHaveBeenCalled()
  })
  it('rejects forged, expired and malformed requests', async () => {
    const e = env()
    const forged = await apiv1.signQuote({ API_SECRET: 'other' }, { v: 1, r: 'near', f: 'BTC.BTC', t: 'ETH.ETH', a: '0.1', s: 100, o: '900000000', x: Date.now() + 60_000 })
    const cases = [
      [{ quote_id: forged, destination: ETH_ADDR, refund_address: BTC_ADDR }, 400, 'invalid_quote_id'],
      [{ quote_id: await quoteId(e, { x: Date.now() - 1 }), destination: ETH_ADDR, refund_address: BTC_ADDR }, 410, 'quote_expired'],
      ['[1,2]', 400, 'invalid_json'],
      ['{"quote_id":"' + 'a'.repeat(5000) + '"}', 413, 'body_too_large'],
    ]
    for (const [body, status, code] of cases) {
      const r = await swapsH.onRequestPost({ request: post('/api/v1/swaps', body), env: e })
      expect(r.status).toBe(status)
      expect((await r.json()).error.code).toBe(code)
    }
  })
  it('passes route errors on with the right status', async () => {
    const e = env()
    fakes.openSwap = async () => { throw new engine.ApiError(409, 'price_moved', 'The price moved. Request a new quote.') }
    const r = await swapsH.onRequestPost({ request: post('/api/v1/swaps', { quote_id: await quoteId(e), destination: ETH_ADDR, refund_address: BTC_ADDR }), env: e })
    expect(r.status).toBe(409)
  })
  it('limits open swaps per connection', async () => {
    const e = env(), ip = freshIp()
    // All but two of the hour's allowance is already used (the per-minute limit would stop 16 requests in a row)
    const { openLimited, OPEN_MAX } = await import('../functions/api/[[path]].js')
    expect(OPEN_MAX).toBe(16)
    const url = new URL('https://meritswap.com/api/v1/swaps')
    for (let i = 0; i < OPEN_MAX - 2; i++) expect(await openLimited(post('/api/v1/swaps', {}, ip), url)).toBe(false)
    const codes = []
    for (let i = 0; i < 4; i++) {
      const r = await swapsH.onRequestPost({ request: post('/api/v1/swaps', { quote_id: await quoteId(e, { a: `0.1${i}` }), destination: ETH_ADDR, refund_address: BTC_ADDR }, ip), env: e })
      codes.push(r.status)
    }
    expect(codes).toEqual([201, 201, 429, 429])
  })
  it('does not open a swap that cannot be tracked', async () => {
    const e = { API_SECRET: 'x' }
    fakes.openSwap = vi.fn(fakes.openSwap)
    const r = await swapsH.onRequestPost({ request: post('/api/v1/swaps', { quote_id: await quoteId(e), destination: ETH_ADDR, refund_address: BTC_ADDR }), env: e })
    expect(r.status).toBe(503)
  })
  it('rejects bad and unknown swap ids', async () => {
    const e = env()
    for (const id of ['../t', 'abc', 'x'.repeat(40)]) {
      const r = await statusH.onRequestGet({ request: get('/api/v1/swaps/' + id), env: e, params: { id } })
      expect(r.status).toBe(400)
    }
    const r = await statusH.onRequestGet({ request: get('/api/v1/swaps/AAAAAAAAAAAAAAAA'), env: e, params: { id: 'AAAAAAAAAAAAAAAA' } })
    expect(r.status).toBe(404)
  })
})

describe('OpenAPI', () => {
  it('describes every endpoint', async () => {
    const j = await openapi.onRequestGet().json()
    expect(j.openapi).toMatch(/^3\.1/)
    expect(Object.keys(j.paths)).toEqual(expect.arrayContaining(['/assets', '/quote', '/swaps', '/swaps/{swap_id}']))
  })
})
