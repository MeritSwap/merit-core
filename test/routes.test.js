// Route answers are checked field by field and every check fails closed: a missing field is a failure.
import { describe, test, expect, beforeEach, vi } from 'vitest';
import { nearOpen, payOpen } from '../src/lib/near.js';
import { nearLimitOpen } from '../src/lib/limit.js';
import { houdiniOpen } from '../src/lib/houdini.js';

const U = '0x86d526d6624AbC0178cF7296cD538Ecc080A95F1';
const R = 'bc1qar0srrr7xfkvy5l643lydnw9re59gtzzwf5mdq';
const BTC = { chain: 'BTC', symbol: 'BTC' }, ETH = { chain: 'ETH', symbol: 'ETH' };
const TOK = [{ blockchain: 'btc', symbol: 'BTC', assetId: 'nep141:btc', decimals: 8 }, { blockchain: 'eth', symbol: 'ETH', assetId: 'nep141:eth', decimals: 18 }];
const mock = (handler) => vi.stubGlobal('fetch', async (url, opt = {}) => {
  const body = opt.body ? JSON.parse(opt.body) : null;
  return { ok: true, status: 200, json: async () => handler(String(url), body) };
});
const near = (echo) => mock((u, b) => u.endsWith('/v0/tokens') ? TOK : {
  quote: { depositAddress: 'bc1qdeposit', amountOutFormatted: '1', amountInFormatted: '0.01', amountOut: '1000000000000000000', minAmountOut: '990000000000000000' },
  quoteRequest: echo(b && { appFees: [], ...b }),
});
const swap = () => nearOpen({ from: BTC, to: ETH, amount: '0.01', dest: U, refundAddr: R, slippageBps: 100 });
beforeEach(() => vi.unstubAllGlobals());

describe('NEAR Intents swap', () => {
  test('full echo passes', async () => { near((b) => b); await expect(swap()).resolves.toMatchObject({ address: 'bc1qdeposit' }); });
  test('missing recipient is blocked', async () => { near((b) => ({ ...b, recipient: undefined })); await expect(swap()).rejects.toThrow(/Security/); });
  test('empty quoteRequest is blocked', async () => { near(() => ({})); await expect(swap()).rejects.toThrow(/Security/); });
  test('other recipient is blocked', async () => { near((b) => ({ ...b, recipient: '0xEVIL' })); await expect(swap()).rejects.toThrow(/Security/); });
  test('other refund address is blocked', async () => { near((b) => ({ ...b, refundTo: 'bc1qevil' })); await expect(swap()).rejects.toThrow(/Security/); });
  test('other destination asset is blocked', async () => { near((b) => ({ ...b, destinationAsset: 'nep141:other' })); await expect(swap()).rejects.toThrow(/Security/); });
});

describe('NEAR Confidential swap', () => {
  const conf = () => nearOpen({ from: BTC, to: ETH, amount: '0.01', dest: U, refundAddr: R, slippageBps: 100, confidential: true });
  test('confirmed confidential passes', async () => { near((b) => b); await expect(conf()).resolves.toMatchObject({ address: 'bc1qdeposit' }); });
  test('missing confidentiality is blocked', async () => { near((b) => ({ ...b, confidentiality: undefined })); await expect(conf()).rejects.toThrow(/confidential/); });
  test('public instead of confidential is blocked', async () => { near((b) => ({ ...b, confidentiality: 'public' })); await expect(conf()).rejects.toThrow(/confidential/); });
});

describe('NEAR limit order', () => {
  const order = (attrs) => mock((u, b) => u.endsWith('/v0/tokens') ? TOK : { data: { id: 'order_abc123', attributes: { depositAddress: 'bc1qdeposit', ...attrs(b.data.attributes) } } });
  const open = () => nearLimitOpen({ from: ETH, to: BTC, amount: '1', price: '0.03', dest: R, refundAddr: U, ttlMs: 864e5 });
  test('full echo passes', async () => { order((a) => a); await expect(open()).resolves.toMatchObject({ address: 'bc1qdeposit' }); });
  test('missing confidentiality is blocked', async () => { order((a) => ({ ...a, confidentiality: undefined })); await expect(open()).rejects.toThrow(/confidential/); });
  test('other recipient is blocked', async () => { order((a) => ({ ...a, recipient: 'bc1qevil' })); await expect(open()).rejects.toThrow(/Security/); });
  test('lower price is blocked', async () => { order((a) => ({ ...a, price: '0.01' })); await expect(open()).rejects.toThrow(/terms/); });
  test('other quantity is blocked', async () => { order((a) => ({ ...a, quantity: '1' })); await expect(open()).rejects.toThrow(/terms/); });
  test('other asset is blocked', async () => { order((a) => ({ ...a, quoteAsset: 'nep141:other' })); await expect(open()).rejects.toThrow(/terms/); });
  test('missing price is blocked', async () => { order((a) => ({ ...a, price: undefined })); await expect(open()).rejects.toThrow(/terms/); });
  test('the cancel token is kept for this browser', async () => {
    mock((u, b) => u.endsWith('/v0/tokens') ? TOK : { data: { id: 'order_abc123', attributes: { depositAddress: 'bc1qdeposit', ...b.data.attributes } }, meta: { meritCancel: 'tok' } });
    await expect(open()).resolves.toMatchObject({ cancelToken: 'tok' });
  });
});

describe('NEAR pay link', () => {
  const pay = () => payOpen({ fa: TOK[0], ta: TOK[1], amountOut: '1', to: U, refundAddr: R });
  test('full echo passes', async () => { near((b) => b); await expect(pay()).resolves.toMatchObject({ address: 'bc1qdeposit' }); });
  test('missing recipient is blocked', async () => { near((b) => ({ ...b, recipient: undefined })); await expect(pay()).rejects.toThrow(/Security/); });
});

describe('Houdini private swap', () => {
  const order = (o) => mock(() => ({ houdiniId: 'h1', depositAddress: 'bc1qdeposit', inAmount: 1, outAmount: 1, expires: new Date(Date.now() + 6e5).toISOString(), ...o }));
  const open = () => houdiniOpen({ quote: { quoteId: 'q', amountIn: 1, amountOut: 1 }, dest: U });
  test('matching recipient passes', async () => { order({ receiverAddress: U }); await expect(open()).resolves.toMatchObject({ source: 'houdini' }); });
  test('missing recipient is blocked', async () => { order({}); await expect(open()).rejects.toThrow(/Security/); });
  test('other recipient is blocked', async () => { order({ receiverAddress: '0xEVIL' }); await expect(open()).rejects.toThrow(/Security/); });
  test('a different amount to send is blocked', async () => { order({ receiverAddress: U, inAmount: 10 }); await expect(houdiniOpen({ quote: { quoteId: 'q', amountIn: 1, amountOut: 1 }, dest: U })).rejects.toThrow(/Security/); });
  test('a missing amount to send is blocked', async () => { order({ receiverAddress: U, inAmount: undefined }); await expect(houdiniOpen({ quote: { quoteId: 'q', amountIn: 1, amountOut: 1 }, dest: U })).rejects.toThrow(/Security/); });
});

describe('NEAR Intents swap terms (December 2026 review)', () => {
  test('larger slippage is blocked', async () => { near((b) => ({ ...b, slippageTolerance: 5000 })); await expect(swap()).rejects.toThrow(/terms/); });
  test('other amount is blocked', async () => { near((b) => ({ ...b, amount: '999' })); await expect(swap()).rejects.toThrow(/terms/); });
  test('exact-output swap is blocked', async () => { near((b) => ({ ...b, swapType: 'EXACT_OUTPUT' })); await expect(swap()).rejects.toThrow(/terms/); });
  test('refund kept inside NEAR is blocked', async () => { near((b) => ({ ...b, refundType: 'INTENTS' })); await expect(swap()).rejects.toThrow(/terms/); });
  test('added app fee is blocked', async () => { near((b) => ({ ...b, appFees: [{ recipient: 'evil.near', fee: 100 }] })); await expect(swap()).rejects.toThrow(/terms/); });
  test('missing app fee list is blocked', async () => { near((b) => { const { appFees, ...x } = b; return x; }); await expect(swap()).rejects.toThrow(/terms/); });
  test('low minimum payout is blocked', async () => {
    mock((u, b) => u.endsWith('/v0/tokens') ? TOK : { quote: { depositAddress: 'bc1qdeposit', amountOutFormatted: '1', amountInFormatted: '0.01', amountOut: '1000000000000000000', minAmountOut: '500000000000000000' }, quoteRequest: { appFees: [], ...b } });
    await expect(swap()).rejects.toThrow(/minimum payout/);
  });
  test('missing minimum payout is blocked', async () => {
    mock((u, b) => u.endsWith('/v0/tokens') ? TOK : { quote: { depositAddress: 'bc1qdeposit', amountOutFormatted: '1', amountInFormatted: '0.01', amountOut: '1000000000000000000' }, quoteRequest: { appFees: [], ...b } });
    await expect(swap()).rejects.toThrow(/minimum payout/);
  });
});
