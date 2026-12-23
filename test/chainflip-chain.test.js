// The Chainflip channel check against chain state, with four real channel records read from Chainflip mainnet on
// 2026-12-23 (opened for this test, never funded). Every field that matters is changed in turn: each must be refused.
import { describe, it, expect, afterEach } from 'vitest'
import { channelKey, checkRecord } from '../src/lib/chainflipchain.js'
import { cfCheckChannel, minPriceX128 } from '../src/lib/chainflipapi.js'
import { cfRpcProblem } from '../functions/api/[[path]].js'

const E = '0x52908400098527886E0F7030069857D2E4169EE7', B = 'bc1qar0srrr7xfkvy5l643lydnw9re59gtzzwf5mdq', S = 'EPjFWdd5AufqSSqeM2qN1xzybapC8G4wEGGkZwyTDt1v', T = 'TR7NHqjeKQxGTCi8q8ZY4pL8otSzgjLj6t'
const EVIL = { Bitcoin: 'bc1qw508d6qejxtdg4y5r3zarvary0c5xw7kv8f3t4', Ethereum: '0x000000000000000000000000000000000000dEaD', Arbitrum: '0x000000000000000000000000000000000000dEaD', Tron: 'TSaFEv33qrhaTZ8SVhtUj9k3Xfp97WRiQJ', Solana: 'Es9vMFrzaCERmJfrF4H2FYD4KCoNkY11McCe8BenwNYB' }
const REAL = [
  ['BTC to ETH', { id: '16255885-Bitcoin-242412', depositAddress: 'bc1pvq0fas6mzk9nraxsqzauqw0aly5wfrnv9lkqw46gc4qnysg2ve7shnj5s5', expiryBlock: 981484n, src: { chain: 'Bitcoin', asset: 'BTC' }, dest: { chain: 'Ethereum', asset: 'ETH' }, destAddress: E, refundAddress: B, minPriceX128: 104628462888984501496693966813778955386974751484725n },
    '0x1e83d2972d3dca3a330d60c2777ee5b8d25683c63fa359116985609830f42054ecb203000000000004601e9ec35b158b31f4d000bbc039fdf928e48e6c2fec075748c54132410a667d009970e89fed3eb4f6984a905f870237f5a8ff5d81675ca1bc823cd80baa46b72e01ecb2030002601e9ec35b158b31f4d000bbc039fdf928e48e6c2fec075748c54132410a667d402254aace1e6cb6c197345ddfe45e180e26b1c8f9f01b3bca6b0036b142d9509c03ecb20375209970e89fed3eb4f6984a905f870237f5a8ff5d81675ca1bc823cd80baa46b72eac5bf90e0000000000ecf90e000000000000010052908400098527886e0f7030069857d2e4169ee7081e83d2972d3dca3a330d60c2777ee5b8d25683c63fa359116985609830f420540500ffcfabb15a98f3dd7da4878b186e534b75afbf40541df21df5fb9fff26cbd08f0000002c0100000202e8df018c7e326cc253faac7e46cdc51e68542c4235eb208b3e4a24f7a58712456320350d358af696470000000000000000000000000164000000000100'],
  ['USDC on Solana to USDT on Tron, split in 3', { id: '16255886-Solana-150351', depositAddress: 'EqWFrwBcuMPimENM7da6kdftH7BDeEuECFddK2h6nz7y', expiryBlock: 485534955n, src: { chain: 'Solana', asset: 'USDC' }, dest: { chain: 'Tron', asset: 'USDT' }, destAddress: T, refundAddress: S, minPriceX128: 335395392304488999430260966212401608371n, dca: { numberOfChunks: 3, chunkIntervalBlocks: 2 } },
    '0x1e83d2972d3dca3a330d60c2777ee5b8d25683c63fa359116985609830f420544f4b020000000000cd94e3952d1463bd083ea84a9c3d06988322b03e0dd88bca55298025cf2a593001fd6a15ea1c00000000ebacf01c00000000001206a614f803b6fd780986a42c78ec9c7f77e6ded13c081e83d2972d3dca3a330d60c2777ee5b8d25683c63fa359116985609830f420540500ffcfabb15a98f3dd7da4878b186e534b75afbf40541df21df5fb9fff26cbd08f0000002c01000004c6fa7af3bedbad3a3d65f36aabc97431b1bbe4c2d2f6e0e47ca60203452f5d61b3b6eb88acfe3e18203c027c8ccd52fc00000000000000000000000000000000000001030000000200000000000100'],
  ['TRX to USDC on Arbitrum', { id: '16255887-Tron-2858', depositAddress: 'TSaFEv33qrhaTZ8SVhtUj9k3Xfp97WRiQJ', expiryBlock: 89154290n, src: { chain: 'Tron', asset: 'TRX' }, dest: { chain: 'Arbitrum', asset: 'USDC' }, destAddress: E, refundAddress: T, minPriceX128: 94793734319039156864128521870158096718n },
    '0x1e83d2972d3dca3a330d60c2777ee5b8d25683c63fa359116985609830f420542a0b000000000000b62270ad354c45768ff8de05b96ad3b08b69972b0002dc1a26050000000071f24f0500000000f26250050000000000070352908400098527886e0f7030069857d2e4169ee7081e83d2972d3dca3a330d60c2777ee5b8d25683c63fa359116985609830f420540500ffcfabb15a98f3dd7da4878b186e534b75afbf40541df21df5fb9fff26cbd08f0000002c01000006a614f803b6fd780986a42c78ec9c7f77e6ded13c4e69a47a74b061a881c5f306f19b50470000000000000000000000000000000000000000000100'],
  ['USDC on Ethereum to BTC', { id: '16255840-Ethereum-2879', depositAddress: '0x39f2bfef61da74c6ec3ea5c4fddc494f50b9041f', expiryBlock: 26701099n, src: { chain: 'Ethereum', asset: 'USDC' }, dest: { chain: 'Bitcoin', asset: 'BTC' }, destAddress: B, refundAddress: E, minPriceX128: BigInt('0x899b03037819084d48515a0ae4915a') },
    '0x1e83d2972d3dca3a330d60c2777ee5b8d25683c63fa359116985609830f420543f0b00000000000039f2bfef61da74c6ec3ea5c4fddc494f50b9041f020200000000000000000f559701000000002b6d97010000000000050202e8df018c7e326cc253faac7e46cdc51e68542c42081e83d2972d3dca3a330d60c2777ee5b8d25683c63fa359116985609830f420540500ffcfabb15a98f3dd7da4878b186e534b75afbf40541df21df5fb9fff26cbd08f000000640000000052908400098527886e0f7030069857d2e4169ee75a91e40a5a51484d08197803039b89000000000000000000000000000000000000000000000100'],
].map(([n, w, r]) => [n, { exactPrice: true, maxFeeBps: 5, dca: null, ...w }, r])

describe.each(REAL)('Chain record: %s', (_, want, rec) => {
  it('passes as it was asked for', () => expect(checkRecord(rec, want)).toBe(true))
  it('another recipient, refund address or coin is refused', () => {
    expect(() => checkRecord(rec, { ...want, destAddress: EVIL[want.dest.chain] })).toThrow(/recipient/)
    expect(() => checkRecord(rec, { ...want, refundAddress: want.src.chain === 'Tron' ? 'TWLpd9LSUJgdVcqxrg2MYnXq7Spkx5r9oz' : EVIL[want.src.chain] })).toThrow(/refund address/)
    expect(() => checkRecord(rec, { ...want, dest: { chain: 'Bsc', asset: 'USDT' }, destAddress: E })).toThrow(/coins/)
  })
  it('a lower price, a higher fee or another split is refused', () => {
    expect(() => checkRecord(rec, { ...want, minPriceX128: want.minPriceX128 + 1n })).toThrow(/price protection/)
    expect(checkRecord(rec, { ...want, exactPrice: false, minPriceX128: want.minPriceX128 + want.minPriceX128 / 100n })).toBe(true)
    expect(() => checkRecord(rec, { ...want, exactPrice: false, minPriceX128: (want.minPriceX128 * 104n) / 100n })).toThrow(/price protection/)
    expect(() => checkRecord(rec, { ...want, maxFeeBps: 4 })).toThrow(/fee/)
    expect(() => checkRecord(rec, { ...want, dca: { numberOfChunks: 9, chunkIntervalBlocks: 2 } })).toThrow(/splits/)
  })
  it('another channel, address or expiry, or an unknown layout, is never accepted', () => {
    expect(checkRecord(rec, { ...want, id: want.id + '1' })).toBe(false)
    expect(checkRecord(rec, { ...want, depositAddress: EVIL[want.src.chain] === want.depositAddress ? T : EVIL[want.src.chain] })).toBe(false)
    expect(checkRecord(rec, { ...want, expiryBlock: want.expiryBlock + 1n })).toBe(false)
    expect(checkRecord(rec, { ...want, expiryBlock: null })).toBe(false)
    expect(checkRecord(rec + '00', want)).toBe(false)
    expect(checkRecord(rec.slice(0, -2), want)).toBe(false)
    expect(checkRecord(null, want)).toBe(false)
  })
  it('the proxy lets exactly this read through', () => {
    const ask = (method, params) => cfRpcProblem('POST', new TextEncoder().encode(JSON.stringify({ id: 1, jsonrpc: '2.0', method, params })))
    const key = channelKey(want.src.chain, want.depositAddress)
    expect(ask('state_getStorage', [key])).toBe('')
    expect(ask('state_getStorage', [key.slice(0, 34) + '0'.repeat(32) + key.slice(66)])).not.toBe('')
    expect(ask('state_getStorage', [key.slice(0, 66)])).not.toBe('')
    expect(ask('state_getKeysPaged', [key, 10])).not.toBe('')
    expect(ask('author_submitExtrinsic', [key])).not.toBe('')
  })
})

describe('Which source confirms a channel', () => {
  const realFetch = globalThis.fetch
  afterEach(() => { globalThis.fetch = realFetch })
  const [, w, rec] = REAL[0]
  const quote = { raw: { srcAsset: w.src, destAsset: w.dest, estimatedPrice: '31.05812299525773655518', depositAmount: '1000000', type: 'REGULAR' }, srcDecimals: 8, expected_amount_out: '31058122' }
  const r = { depositChannelId: w.id, depositAddress: w.depositAddress, depositChannelExpiryBlock: w.expiryBlock }
  let asked = 0
  const service = { getStatusV2: async () => { asked++; throw new Error('429') } }
  const run = (dest = E) => cfCheckChannel(service, r, { quote, destAddress: dest, refundAddress: B, slippageBps: 100 }, 2, 1)
  const rpc = (body, status = 200) => { asked = 0; globalThis.fetch = async (u, i) => { expect(String(u)).toBe('/api/cfrpc'); expect(JSON.parse(i.body).params[0]).toBe(channelKey('Bitcoin', w.depositAddress)); return new Response(JSON.stringify(body), { status }) } }

  it('the price sent matches the price stored on chain', () => expect(minPriceX128(quote.raw.estimatedPrice, 100, 8, 18)).toBe(w.minPriceX128))
  it('chain state alone is enough: the swap service is not asked', async () => { rpc({ result: rec }); expect(await run()).toBe(true); expect(asked).toBe(0) })
  it('a wrong channel on chain is refused at once', async () => { rpc({ result: rec }); await expect(run(EVIL.Ethereum)).rejects.toThrow(/recipient/); expect(asked).toBe(0) })
  it('if neither source can confirm it, nothing is given', async () => { rpc({}, 500); await expect(run()).rejects.toThrow(/couldn't confirm/); expect(asked).toBe(2) })
})
