// December 2026 audit: each check is tested for a missing field, a wrong but plausible field, and the right answer.
import { describe, test, expect, beforeEach, vi } from 'vitest';
import { sameAddr } from '../src/lib/address.js';
import { memoAssetOk, memoHasDest } from '../src/lib/guard.js';
import { relayOpen, relayStatus } from '../src/lib/relay.js';
import { cfCheckChannel } from '../src/lib/chainflip.js';
import { keyedId, swapKey } from '../functions/_shared/short.js';

const EVM = '0x86d526d6624AbC0178cF7296cD538Ecc080A95F1';
const BC1 = 'bc1qar0srrr7xfkvy5l643lydnw9re59gtzzwf5mdq';
const SOL = 'Fh79eDo3NvuDUDDyV9ujBg8SjBT2CCpTf8CUucMKQuo3';
beforeEach(() => vi.unstubAllGlobals());

describe('sameAddr', () => {
  test('EVM ignores case', () => expect(sameAddr(EVM, EVM.toLowerCase())).toBe(true));
  test('bech32 ignores case', () => expect(sameAddr(BC1, BC1.toUpperCase())).toBe(true));
  test('base58 keeps case', () => expect(sameAddr(SOL, SOL.toLowerCase())).toBe(false));
  test('BCH prefix is optional', () => expect(sameAddr('bitcoincash:qr95sy3j9xwd2ap32xkykttr4cvcu7as4y0qverfuy', 'qr95sy3j9xwd2ap32xkykttr4cvcu7as4y0qverfuy')).toBe(true));
  test('missing is never the same', () => { expect(sameAddr('', '')).toBe(false); expect(sameAddr(undefined, EVM)).toBe(false); });
  test('memo dest with base58 in other case is blocked', () => expect(() => memoHasDest(`=:o:${SOL.toLowerCase()}:0/1/0:merit:0`, SOL)).toThrow(/Security/));
});

describe('memo asset and fee', () => {
  const T = 't1HsdDMzmJfq4vc7T17XYjEkLMLvbgM1fCi';
  test('THORChain short codes (live)', () => {
    expect(() => memoAssetOk(`=:z:${T}:0/0/115:merit:0`, 'ZEC.ZEC')).not.toThrow();
    expect(() => memoAssetOk(`=:o:${SOL}:0/1/0:merit:0`, 'SOL.SOL')).not.toThrow();
    expect(() => memoAssetOk(`=:tr:TX:0/1/0:merit:0`, 'TRON.TRX')).not.toThrow();
    expect(() => memoAssetOk(`=:c:qr95:0/0/2:merit:0`, 'BCH.BCH')).not.toThrow();
  });
  test('wrong coin is blocked', () => expect(() => memoAssetOk(`=:b:${BC1}:0/1/0:merit:0`, 'ZEC.ZEC')).toThrow(/coin/));
  test('unknown short code fails closed', () => expect(() => memoAssetOk(`=:q:${BC1}:0/1/0`, 'BTC.BTC')).toThrow(/coin/));
  test('missing asset is blocked', () => expect(() => memoAssetOk(`=::${BC1}`, 'BTC.BTC')).toThrow(/coin/));
  test('token by name, with or without contract end', () => {
    const id = 'ETH.USDC-0XA0B86991C6218B36C1D19D4A2E9EB0CE3606EB48';
    expect(() => memoAssetOk(`=:ETH.USDC:${EVM}:0/1/0:merit:0`, id)).not.toThrow();
    expect(() => memoAssetOk(`=:ETH.USDC-6EB48:${EVM}:0/1/0:merit:0`, id)).not.toThrow();
    expect(() => memoAssetOk(`=:ETH.USDC-DEAD1:${EVM}:0/1/0:merit:0`, id)).toThrow(/coin/);
    expect(() => memoAssetOk(`=:BSC.USDC:${EVM}:0/1/0:merit:0`, id)).toThrow(/coin/);
    expect(() => memoAssetOk(`=:ETH.USDT:${EVM}:0/1/0:merit:0`, id)).toThrow(/coin/);
  });
  test('Maya codes differ from THORChain', () => {
    expect(() => memoAssetOk(`=:a:${EVM}:0/1/0`, 'ARB.ETH', { maya: true })).not.toThrow();
    expect(() => memoAssetOk(`=:d:XoZKk1h2REdnyzaRaVp8qN9TqTTgruez7f`, 'DASH.DASH', { maya: true })).not.toThrow();
    expect(() => memoAssetOk(`=:a:${EVM}:0/1/0`, 'ARB.ETH')).toThrow(/coin/);
  });
  test('affiliate: none or merit at 0 only', () => {
    expect(() => memoAssetOk(`=:b:${BC1}:0/1/0`, 'BTC.BTC')).not.toThrow();
    expect(() => memoAssetOk(`=:b:${BC1}:0/1/0:merit:0`, 'BTC.BTC')).not.toThrow();
    expect(() => memoAssetOk(`=:b:${BC1}:0/1/0:evil:0`, 'BTC.BTC')).toThrow(/fee/);
    expect(() => memoAssetOk(`=:b:${BC1}:0/1/0:merit:50`, 'BTC.BTC')).toThrow(/fee/);
    expect(() => memoAssetOk(`=:b:${BC1}:0/1/0:merit/evil:0/50`, 'BTC.BTC')).toThrow(/fee/);
    expect(() => memoAssetOk(`=:b:${BC1}:0/1/0::50`, 'BTC.BTC')).toThrow(/fee/);
  });
});

describe('Relay deposit address', () => {
  const NATIVE = '0x0000000000000000000000000000000000000000';
  const BTCID = 8253038, BTCCUR = 'bc1qqqqqqqqqqqqqqqqqqqqqqqqqqqqqqqqqqqqqqqqqqq';
  const quote = (over = {}) => ({
    requestId: '0x' + 'a'.repeat(64),
    steps: [{ depositAddress: 'bc1qdeposit' }],
    details: {
      recipient: EVM,
      currencyIn: { currency: { chainId: BTCID, address: BTCCUR }, amountFormatted: '0.01' },
      currencyOut: { currency: { chainId: 1, address: NATIVE }, amountFormatted: '0.3', minimumAmount: '297000000000000000' },
      ...over,
    },
  });
  let sent = null;
  const stub = (q) => vi.stubGlobal('fetch', async (url, opt = {}) => {
    const u = String(url), body = opt.body ? JSON.parse(opt.body) : null;
    if (u.includes('quote/v2')) sent = body;
    let j;
    if (u.endsWith('/chains')) j = { chains: [{ id: 1, currency: { address: NATIVE } }, { id: BTCID, currency: { address: BTCCUR } }] };
    else if (u.includes('currencies/v2')) j = body.chainIds[0] === 1 ? [{ address: NATIVE, symbol: 'ETH', decimals: 18 }] : [{ address: BTCCUR, symbol: 'BTC', decimals: 8 }];
    else if (u.includes('quote/v2')) j = q;
    else if (u.includes('requests/v3')) j = q;
    return { ok: true, status: 200, json: async () => j };
  });
  const open = (slippageBps = 100) => relayOpen({ from: { chain: 'BTC', symbol: 'BTC' }, to: { chain: 'ETH', symbol: 'ETH' }, amount: '0.01', dest: EVM, refundAddr: BC1, slippageBps });
  test('right answer passes', async () => { stub(quote()); await expect(open()).resolves.toMatchObject({ address: 'bc1qdeposit', amount: '0.01' }); });
  test('Merit\'s seal from the proxy is kept with the deposit (and nothing else is)', async () => {
    stub({ ...quote(), merit_seal: 'S'.repeat(24) });
    await expect(open()).resolves.toMatchObject({ seal: 'S'.repeat(24) });
    stub({ ...quote(), merit_seal: '<script>' });
    expect((await open()).seal).toBeUndefined();
  });
  test('the user\'s max slippage is sent to Relay', async () => { stub(quote()); await open(100); expect(sent.slippageTolerance).toBe('100'); });
  test('no max slippage fails closed', async () => { stub(quote()); await expect(open(null)).rejects.toThrow(/slippage/); });
  test('a minimum below the max slippage is blocked', async () => {
    stub(quote({ currencyOut: { currency: { chainId: 1, address: NATIVE }, amountFormatted: '0.3', minimumAmount: '294000000000000000' } }));
    await expect(open(100)).rejects.toThrow(/minimum payout/);
  });
  test('a missing minimum fails closed', async () => {
    stub(quote({ currencyOut: { currency: { chainId: 1, address: NATIVE }, amountFormatted: '0.3' } }));
    await expect(open(100)).rejects.toThrow(/minimum payout/);
  });
  test('missing amount fails closed (no fallback to our own number)', async () => {
    stub(quote({ currencyIn: { currency: { chainId: BTCID, address: BTCCUR } } }));
    await expect(open()).rejects.toThrow(/amount/);
  });
  test('other output coin is blocked', async () => {
    stub(quote({ currencyOut: { currency: { chainId: 1, address: '0xdac17f958d2ee523a2206206994597c13d831ec7' }, amountFormatted: '0.3' } }));
    await expect(open()).rejects.toThrow(/different coin/);
  });
  test('other output chain is blocked', async () => {
    stub(quote({ currencyOut: { currency: { chainId: 56, address: NATIVE }, amountFormatted: '0.3' } }));
    await expect(open()).rejects.toThrow(/different coin/);
  });
  test('missing currency info is blocked', async () => { stub(quote({ currencyIn: undefined })); await expect(open()).rejects.toThrow(/Security/); });
  test('missing recipient is blocked', async () => { stub(quote({ recipient: undefined })); await expect(open()).rejects.toThrow(/recipient/); });
  test('status ignores someone else\'s request', async () => {
    stub({ requests: [{ depositAddress: 'bc1qother', status: 'success', data: {} }, { depositAddress: null, recipient: '0xEVIL', status: 'success', data: {} }] });
    await expect(relayStatus('bc1qdeposit', null, EVM)).resolves.toBe(null);
  });
  test('status accepts our own request', async () => {
    stub({ requests: [{ depositAddress: 'bc1qdeposit', status: 'success', data: {} }] });
    await expect(relayStatus('bc1qdeposit')).resolves.toMatchObject({ status: 'success' });
  });
});

describe('Chainflip channel read-back', () => {
  const quote = { raw: { srcAsset: { chain: 'Bitcoin', asset: 'BTC' }, destAsset: { chain: 'Ethereum', asset: 'ETH' }, depositAmount: '1000000' }, srcDecimals: 8, expected_amount_out: '30000000' };
  const r = { depositChannelId: '1-Bitcoin-1', depositAddress: 'bc1qdeposit' };
  const st = (over = {}) => ({
    srcAsset: 'BTC', srcChain: 'Bitcoin', destAsset: 'ETH', destChain: 'Ethereum', destAddress: EVM,
    depositChannel: { id: '1-Bitcoin-1', depositAddress: 'bc1qdeposit' },
    fillOrKillParams: { refundAddress: BC1, minPrice: '29.8' },
    ...over,
  });
  const check = (s) => cfCheckChannel({ getStatusV2: async () => s }, r, { quote, destAddress: EVM, refundAddress: BC1, slippageBps: 100 }, 2, 1);
  test('right channel passes', async () => { await expect(check(st())).resolves.toBeTruthy(); });
  test('channel not found fails closed', async () => { await expect(check(null)).rejects.toThrow(/confirm/); });
  test('other recipient is blocked', async () => { await expect(check(st({ destAddress: '0x000000000000000000000000000000000000dEaD' }))).rejects.toThrow(/recipient/); });
  test('missing refund address is blocked', async () => { await expect(check(st({ fillOrKillParams: { minPrice: '29.8' } }))).rejects.toThrow(/refund/); });
  test('other refund address is blocked', async () => { await expect(check(st({ fillOrKillParams: { refundAddress: 'bc1qevil', minPrice: '29.8' } }))).rejects.toThrow(/refund/); });
  test('other deposit address is blocked', async () => { await expect(check(st({ depositChannel: { depositAddress: 'bc1qother' } }))).rejects.toThrow(/deposit address/); });
  test('other coin or chain is blocked', async () => {
    await expect(check(st({ destAsset: 'USDC' }))).rejects.toThrow(/coins/);
    await expect(check(st({ destChain: 'Arbitrum' }))).rejects.toThrow(/coins/);
  });
  test('lowered price protection is blocked', async () => {
    await expect(check(st({ fillOrKillParams: { refundAddress: BC1, minPrice: '20' } }))).rejects.toThrow(/price protection/);
    await expect(check(st({ fillOrKillParams: { refundAddress: BC1 } }))).rejects.toThrow(/price protection/);
  });
});

describe('Tracking link codes', () => {
  const vault = 'bc1qvault000000000000000000000000000000000';
  const a = { s: 'thorchain', a: vault, m: '=:e:0xA:1/1/0', n: '0.01', d: '0xA', c: 1 };
  const b = { ...a, m: '=:e:0xB:1/1/0', d: '0xB', c: 2 };
  test('two THORChain swaps to the same vault get different codes', async () => {
    expect(await keyedId(a, { TRACK_SECRET: 's' })).not.toBe(await keyedId(b, { TRACK_SECRET: 's' }));
  });
  test('same swap, same code', async () => expect(await keyedId(a, { TRACK_SECRET: 's' })).toBe(await keyedId({ ...a, u: 99 }, { TRACK_SECRET: 's' })));
  test('code depends on the server key', async () => expect(await keyedId(a, { TRACK_SECRET: 's' })).not.toBe(await keyedId(a, { TRACK_SECRET: 't' })));
  test('code format', async () => expect(await keyedId(a, { TRACK_SECRET: 's' })).toMatch(/^[0-9A-Za-z]{24}$/));
  test('swapKey ignores browser-only fields', () => expect(swapKey(a)).toBe(swapKey({ ...a, u: 5, o: 1 })));
});

describe('Layerswap payout token', async () => {
  const { layerswapOpen } = await import('../src/lib/layerswap.js');
  const USDC = '0x833589fcd6edb6e08f4c7c32d4f71b54bda02913', USDT = '0xfde4c96c8593536e31f229ea8f37b2ada2699bb2';
  const stub = (dtok) => vi.stubGlobal('fetch', async (url) => {
    const u = String(url); let j;
    if (u.includes('api/v2/networks')) j = { data: [
      { name: 'ETHEREUM_MAINNET', tokens: [{ symbol: 'ETH', decimals: 18 }] },
      { name: 'BASE_MAINNET', tokens: [{ symbol: 'USDC', contract: USDC, decimals: 6 }, { symbol: 'USDT', contract: USDT, decimals: 6 }] }] };
    else if (u.includes('destinations')) j = { data: [{ name: 'BASE_MAINNET', tokens: [{ symbol: 'USDC' }, { symbol: 'USDT' }] }] };
    else if (u.includes('api/v2/swaps')) j = { data: {
      swap: { id: 'abc', destination_address: EVM, source_network: { name: 'ETHEREUM_MAINNET' }, destination_network: { name: 'BASE_MAINNET' }, destination_token: dtok },
      quote: { min_receive_amount: 99 }, deposit_actions: [{ to_address: '0x1111111111111111111111111111111111111111', network: { name: 'ETHEREUM_MAINNET' }, token: { symbol: 'ETH' }, amount: 0.05 }] } };
    return { ok: true, status: 200, json: async () => j };
  });
  const open = () => layerswapOpen({ from: { chain: 'ETH', symbol: 'ETH', id: 'ETH.ETH' }, to: { chain: 'BASE', symbol: 'USDC', address: USDC, id: 'BASE.USDC-' + USDC }, amount: '0.05', dest: EVM, refundAddr: EVM, slippageBps: 100 });
  test('right token passes or fails only for other reasons', async () => {
    stub({ symbol: 'USDC', contract: USDC });
    await open().then(() => {}, (e) => expect(e.message).not.toMatch(/payout token/));
  });
  test('other token is blocked', async () => { stub({ symbol: 'USDT', contract: USDT }); await expect(open()).rejects.toThrow(/payout token/); });
  test('same symbol, other contract is blocked', async () => { stub({ symbol: 'USDC', contract: USDT }); await expect(open()).rejects.toThrow(/payout token/); });
  test('missing token is blocked', async () => { stub(undefined); await expect(open()).rejects.toThrow(/payout token/); });
});
