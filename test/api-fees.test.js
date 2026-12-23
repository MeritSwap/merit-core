// Integrator fees on RIFT and Chainflip: the fee must be exactly the one asked for, paid to the app's own address or
// account, at every step (quote, order, channel on chain). The RIFT answers are real ones (2026-12-23).
import { describe, it, expect, beforeAll, afterEach } from 'vitest'

const engine = await import('../src/lib/engine.js')
const { riftOpen, riftQuote } = await import('../src/lib/rift.js')
const cf = await import('../src/lib/chainflipapi.js')
const chain = await import('../src/lib/chainflipchain.js')
const { cfBrokerProblem, outsideFeeProblem } = await import('../functions/api/[[path]].js')

const A = (id, address = '') => ({ id, chain: id.split('.')[0], symbol: id.split('.')[1].split('-')[0], address, priceUSD: 1, depthUSD: 1e8 })
const BTC = A('BTC.BTC'), ETH = A('ETH.ETH'), SOL = A('SOL.SOL')
const E = '0x52908400098527886E0F7030069857D2E4169EE7', APP = '0x86d526d6624AbC0178cF7296cD538Ecc080A95F1', EVIL = '0x000000000000000000000000000000000000dEaD'
const B = 'bc1qar0srrr7xfkvy5l643lydnw9re59gtzzwf5mdq', APPB = 'bc1qw508d6qejxtdg4y5r3zarvary0c5xw7kv8f3t4'
const ACCT = 'cFPetjK989a1kEU2z4rMTp9B863TQcFfRAaKGSDN9pPUkbfL2', OTHER = 'cFP26zos8XPYBHGU1wo18LgrbU9sp2wwySKoHeb5KG3bB571A', BAAS = 'cFJZVRaybb2PBwxTiAiRLiQfHY4KPB3RpJK22Q7Fhqk979aCH'
const realFetch = globalThis.fetch
const json = (b, status = 200) => new Response(JSON.stringify(b), { status, headers: { 'content-type': 'application/json' } })
const enc = (x) => new TextEncoder().encode(JSON.stringify(x))
beforeAll(() => engine.useMetaSource(async () => ({ pieces: { thor: [BTC, ETH, SOL], maya: [], memoless: [], near: null, relay: null, bob: null, layerswap: null } })))
afterEach(() => { globalThis.fetch = realFetch })

describe('RIFT integrator fee', () => {
  const QID = '01a2a442-f945-7181-adb4-2664f5a20eef', OID = '01a0e938-96a9-7d92-a5cb-bab585c2fc47'
  const q = (o = {}) => ({ id: QID, from: 'bitcoin.btc', to: 'ethereum.eth', amount_in: '0.05', estimated_amount_out: '1.543886917760714007', route: [{ type: 'venue', venue: 'near_intents' }, { type: 'delivery', amount_in: '1.548560059385729958', execution_cost: '0.00002754407909605', integrator_fee: '0.004645597545919901', amount_out: '1.543886917760714007' }], integrator_fee_bps: 30, integrator_fee_recipient: APP.toLowerCase(), ...o })
  const o = (x = {}) => ({ id: OID, quote_id: QID, from: 'bitcoin.btc', to: 'ethereum.eth', amount_in: '0.05', to_address: E, refund_address: B, deposit_address: 'bc1pvq0fas6mzk9nraxsqzauqw0aly5wfrnv9lkqw46gc4qnysg2ve7shnj5s5', integrator_fee_bps: 30, integrator_fee_recipient: APP.toLowerCase(), ...x })
  const sent = []
  const rift = (qq = q(), oo = o()) => { sent.length = 0; globalThis.fetch = async (u, i) => { sent.push(JSON.parse(i.body)); return json(String(u).endsWith('/order') ? oo : qq) } }
  const appFee = { recipient: APP, bps: 30 }
  const open = (f = appFee) => riftOpen({ from: BTC, to: ETH, amount: '0.05', dest: E, refundAddr: B, appFee: f })

  it('is asked for and shown in the coin received', async () => {
    rift()
    const { quotes } = await engine.quoteAll({ from: BTC, to: ETH, amount: '0.05', slippageBps: 100, fee: engine.parseFee({ bps: 30, address: APP }) })
    const r = quotes.find((x) => x.route === 'rift')
    expect(r).toMatchObject({ expectedE8: 154388691n, feeShareBps: 30, feeOutE8: '464559', feeRecipient: APP })
    expect(sent.find((s) => s.from === 'bitcoin.btc')).toMatchObject({ integrator_fee_bps: 30, integrator_fee_recipient: APP })
  })
  it('an order with exactly this fee opens', async () => { rift(); await expect(open()).resolves.toMatchObject({ source: 'rift', id: OID }) })
  const bad = [
    ['another recipient in the quote', [q({ integrator_fee_recipient: EVIL }), o()]], ['another rate in the quote', [q({ integrator_fee_bps: 100 }), o()]],
    ['another recipient in the order', [q(), o({ integrator_fee_recipient: EVIL })]], ['another rate in the order', [q(), o({ integrator_fee_bps: 31 })]], ['no fee in the order', [q(), o({ integrator_fee_bps: null, integrator_fee_recipient: null })]],
    ['more taken than the rate', [q({ route: [{ type: 'delivery', amount_in: '1.5', integrator_fee: '0.01', amount_out: '1.49' }] }), o()]],
    ['a fee too small to pay', [q({ route: [{ type: 'delivery', amount_in: '1.5', integrator_fee: '0', amount_out: '1.5' }] }), o()]],
  ]
  for (const [n, a] of bad) it(`refused: ${n}`, async () => { rift(...a); await expect(open()).rejects.toThrow(/fee/) })
  it('without a fee asked for, any fee is refused', async () => { rift(); await expect(open(null)).rejects.toThrow(/didn't ask for/); await expect(riftQuote({ from: BTC, to: ETH, amount: '0.05' })).rejects.toThrow(/didn't ask for/) })
  it('is paid on the chain of the coin received', () => {
    const fee = engine.parseFee({ bps: 30, address: APP, btc: APPB })
    expect(engine.appFeeFor('rift', fee, ETH).recipient).toBe(APP)
    expect(engine.appFeeFor('rift', fee, BTC).recipient).toBe(APPB)
    expect(engine.appFeeFor('rift', fee, SOL)).toBe(null)
    expect(engine.appFeeFor('rift', engine.parseFee({ bps: 30, address: APP }), BTC)).toBe(null)
    expect(() => engine.parseFee({ bps: 30, btc: 'bc1qnope' })).toThrow(/Bitcoin address/)
    expect(engine.feeFromQuote('rift', 30, APPB, BTC)).toMatchObject({ btc: APPB, evm: null })
    expect(engine.feeFromQuote('rift', 30, APP, ETH)).toMatchObject({ btc: null, evm: APP })
  })
  it('nobody outside can use our key with a fee', () => expect(outsideFeeProblem('rift', 'quote', 'POST', enc({ integrator_fee_bps: 30, integrator_fee_recipient: APP }), '')).toBe('fees'))
})

describe('Chainflip integrator fee', () => {
  const list = [[OTHER, { short_id: 81, withdrawal_address: EVIL.toLowerCase() }], [ACCT, { short_id: 115, withdrawal_address: APP.toLowerCase() }]]
  const appFee = { recipient: ACCT, bps: 30 }
  const quote = { egressAmount: '3096594', estimatedPrice: '31.05', type: 'REGULAR', estimatedDurationSeconds: 1014, srcAsset: { chain: 'Bitcoin', asset: 'BTC' }, destAsset: { chain: 'Ethereum', asset: 'ETH' }, depositAmount: '5000000', recommendedRetryDurationMinutes: 30 }
  const channel = (brokers) => ({ state: 'WAITING', srcAsset: 'BTC', srcChain: 'Bitcoin', destAsset: 'ETH', destChain: 'Ethereum', destAddress: E, brokers, depositChannel: { depositAddress: B }, fillOrKillParams: { refundAddress: APPB, minPrice: '30.75' } })
  const stub = (brokers = [{ account: BAAS, commissionBps: 5 }, { account: ACCT, commissionBps: 30 }]) => {
    const calls = []
    globalThis.fetch = async (u, i) => {
      u = String(u); calls.push([u, i?.body])
      if (u === '/api/cfrpc') return json(JSON.parse(i.body).method === 'cf_get_affiliates' ? { result: list } : { error: {} })
      if (u.startsWith('/api/cf/v2/quote')) return json([{ ...quote, egressAmount: '1552500000000000000' }])
      if (u === '/api/cfbroker') return json([{ result: { address: B, issued_block: 1, channel_id: 2, source_chain_expiry_block: 9 } }])
      if (u.startsWith('/api/cf/v2/swaps/')) return json(channel(brokers))
      return json({}, 404)
    }
    return calls
  }
  const open = async (f = appFee) => cf.cfApiOpenChannel({ quote: await cf.cfApiQuote({ from: BTC, to: ETH, amount: '0.05', appFee: f }), destAddress: E, refundAddress: APPB, slippageBps: 100, appFee: f }, { tries: 1, wait: 1 })

  it('account addresses are checked with their checksum', () => {
    expect(chain.accountBytes(ACCT)).toHaveLength(32)
    expect(chain.accountBytes(ACCT.slice(0, -1) + (ACCT.endsWith('2') ? '3' : '2'))).toBe(null)
    expect(chain.accountBytes(E)).toBe(null)
  })
  it('the account is found from the app\'s own address only', async () => {
    stub()
    expect(await cf.cfFeeAccount(APP)).toBe(ACCT)
    expect(await cf.cfFeeAccount(E)).toBe(null)
  })
  it('is priced with the fee on top of the broker\'s', async () => {
    const calls = stub()
    const { quotes } = await engine.quoteAll({ from: BTC, to: ETH, amount: '0.05', slippageBps: 100, fee: engine.parseFee({ bps: 30, address: APP }) })
    expect(quotes.find((x) => x.route === 'chainflip')).toMatchObject({ feeRecipient: ACCT, feeShareBps: 30 })
    expect(calls.find(([u]) => u.includes('/v2/quote'))[0]).toContain('brokerCommissionBps=35')
    const none = await engine.quoteAll({ from: BTC, to: ETH, amount: '0.05', slippageBps: 100, fee: engine.parseFee({ bps: 30, address: E }) })
    expect(none.unavailable.find((x) => x.route === 'chainflip').reason).toMatch(/chainflip-broker\.io/)
  })
  it('a channel with exactly this fee opens, and the proxy lets only our own server ask for it', async () => {
    const calls = stub()
    await expect(open()).resolves.toMatchObject({ address: B })
    const body = calls.find(([u]) => u === '/api/cfbroker')[1]
    expect(JSON.parse(body)[0].params[6]).toEqual([{ account: ACCT, bps: 30 }])
    expect(JSON.parse(body)[0].params[3]).toBe(0)
    expect(cfBrokerProblem('POST', new TextEncoder().encode(body), true)).toBe('')
    expect(cfBrokerProblem('POST', new TextEncoder().encode(body))).toBe('fees')
    for (const a of [[{ account: ACCT, bps: 101 }], [{ account: ACCT, bps: 0 }], [{ account: 'x', bps: 30 }], [{ account: ACCT, bps: 30 }, { account: OTHER, bps: 30 }]]) {
      const m = JSON.parse(body); m[0].params[6] = a
      expect(cfBrokerProblem('POST', enc(m), true)).toBe('fees')
    }
  })
  const wrong = [['another account', [{ account: BAAS, commissionBps: 5 }, { account: OTHER, commissionBps: 30 }]], ['another rate', [{ account: BAAS, commissionBps: 5 }, { account: ACCT, commissionBps: 60 }]], ['an extra fee', [{ account: BAAS, commissionBps: 5 }, { account: ACCT, commissionBps: 30 }, { account: OTHER, commissionBps: 10 }]], ['no fee', [{ account: BAAS, commissionBps: 5 }]]]
  for (const [n, b] of wrong) it(`refused: ${n} on the channel`, async () => { stub(b); await expect(open()).rejects.toThrow(/integrator fee/) })

  it('the on-chain record is checked the same way (a real record, with the zero-fee entry of our own account)', () => {
    const rec = '0x1e83d2972d3dca3a330d60c2777ee5b8d25683c63fa359116985609830f420543f0b00000000000039f2bfef61da74c6ec3ea5c4fddc494f50b9041f020200000000000000000f559701000000002b6d97010000000000050202e8df018c7e326cc253faac7e46cdc51e68542c42081e83d2972d3dca3a330d60c2777ee5b8d25683c63fa359116985609830f420540500ffcfabb15a98f3dd7da4878b186e534b75afbf40541df21df5fb9fff26cbd08f000000640000000052908400098527886e0f7030069857d2e4169ee75a91e40a5a51484d08197803039b89000000000000000000000000000000000000000000000100'
    const want = { id: '16255840-Ethereum-2879', depositAddress: '0x39f2bfef61da74c6ec3ea5c4fddc494f50b9041f', expiryBlock: 26701099n, src: { chain: 'Ethereum', asset: 'USDC' }, dest: { chain: 'Bitcoin', asset: 'BTC' }, destAddress: B, refundAddress: E, minPriceX128: 1n, exactPrice: false, dca: null, maxFeeBps: 5 }
    const fee30 = rec.replace('ffcfabb15a98f3dd7da4878b186e534b75afbf40541df21df5fb9fff26cbd08f0000', 'ffcfabb15a98f3dd7da4878b186e534b75afbf40541df21df5fb9fff26cbd08f1e00')
    expect(chain.checkRecord(rec, want)).toBe(true)
    expect(chain.checkRecord(fee30, { ...want, appFee })).toBe(true)
    expect(() => chain.checkRecord(rec, { ...want, appFee })).toThrow(/integrator fee/)
    expect(() => chain.checkRecord(fee30, { ...want, appFee: { ...appFee, bps: 20 } })).toThrow(/integrator fee/)
    expect(() => chain.checkRecord(fee30, want)).toThrow(/higher fee/)
    expect(() => chain.checkRecord(fee30, { ...want, appFee: { recipient: OTHER, bps: 30 } })).toThrow(/fee/)
  })
})

describe('Layerswap integrator fee', async () => {
  const { layerswapOpen, layerswapQuote, layerswapSeed } = await import('../src/lib/layerswap.js')
  const appFee = { recipient: APP, bps: 30 }
  const fee = (o = {}) => ({ integrator_fee_bps: 30, integrator_fee: 0.00006, integrator_fee_splits: [{ recipient: APP, bps: 30 }], ...o })
  const none = { integrator_fee_splits: [] }
  const sent = []
  const stub = (swapFee, quoteFee = swapFee) => {
    sent.length = 0
    layerswapSeed([{ name: 'BITCOIN_MAINNET', tokens: [{ symbol: 'BTC', contract: null, decimals: 8 }] }, { name: 'ETHEREUM_MAINNET', tokens: [{ symbol: 'ETH', contract: null, decimals: 18 }] }])
    globalThis.fetch = async (u, i) => {
      u = String(u); if (i?.body) sent.push([u, JSON.parse(i.body)])
      if (u.includes('/destinations')) return json({ data: [{ name: 'ETHEREUM_MAINNET', tokens: [{ symbol: 'ETH' }] }] })
      const quote = { receive_amount: 0.6178, min_receive_amount: 0.6116, avg_completion_time: '00:15:06', ...quoteFee }
      if (u.includes('/quote')) return json({ data: { quote } })
      return json({ data: { quote, swap: { id: '0f8fad5b-d9cb-469f-a165-70867728950e', destination_address: E, source_network: { name: 'BITCOIN_MAINNET' }, destination_network: { name: 'ETHEREUM_MAINNET' }, destination_token: { symbol: 'ETH', contract: null }, requested_amount: 0.02, ...swapFee }, deposit_actions: [{ to_address: APPB, network: { name: 'BITCOIN_MAINNET' }, token: { symbol: 'BTC' }, amount: 0.02 }] } })
    }
  }
  const open = (f = appFee) => layerswapOpen({ from: BTC, to: ETH, amount: '0.02', dest: E, refundAddr: B, slippageBps: 100, appFee: f })
  it('is asked for in the quote and the swap, and opens when it matches', async () => {
    stub(fee())
    await expect(layerswapQuote({ from: BTC, to: ETH, amount: '0.02', slippageBps: 100, appFee })).resolves.toMatchObject({ source: 'layerswap' })
    await expect(open()).resolves.toMatchObject({ address: APPB })
    for (const [, b] of sent) expect(b.integrator_fee_splits).toEqual([{ recipient: APP, bps: 30 }])
    expect(sent).toHaveLength(2)
  })
  it('without a fee nothing is asked for, and any fee is refused', async () => {
    stub(none); await expect(open(null)).resolves.toMatchObject({ address: APPB }); expect(sent[0][1]).not.toHaveProperty('integrator_fee_splits')
    stub(fee()); await expect(open(null)).rejects.toThrow(/didn't ask for/)
    await expect(layerswapQuote({ from: BTC, to: ETH, amount: '0.02', slippageBps: 100 })).rejects.toThrow(/didn't ask for/)
  })
  const wrong = [['another recipient', fee({ integrator_fee_splits: [{ recipient: EVIL, bps: 30 }] })], ['another rate', fee({ integrator_fee_bps: 60, integrator_fee_splits: [{ recipient: APP, bps: 60 }] })], ['a second recipient', fee({ integrator_fee_bps: 40, integrator_fee_splits: [{ recipient: APP, bps: 30 }, { recipient: EVIL, bps: 10 }] })], ['no fee', none]]
  for (const [n, f] of wrong) it(`refused: ${n}`, async () => { stub(f, fee()); await expect(open()).rejects.toThrow(/integrator fee/) })
  it('nobody outside can add a fee, or have ours sponsor theirs', () => {
    expect(outsideFeeProblem('layerswap', 'api/v2/swaps', 'POST', enc({ integrator_fee_splits: [{ recipient: APP, bps: 30 }] }), '')).toBe('fees')
    expect(outsideFeeProblem('layerswap', 'api/v2/swaps', 'POST', enc({ fee_sponsorship_percentage: 100 }), '')).toBe('fees')
    expect(outsideFeeProblem('layerswap', 'api/v2/swaps', 'POST', enc({ amount: 1, refuel: false }), '')).toBe('')
  })
})
