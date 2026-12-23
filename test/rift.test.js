// Rift: every order is checked field by field before a deposit address is shown, the proxy never lets a fee or
// another integrator through, and a swap only counts as Merit's when Merit's server opened the order.
import { describe, test, expect, beforeEach, afterEach, vi } from 'vitest';
import { riftAsset, riftPair, riftOpen, riftQuote, riftStatus, riftEchoOk, to1e8 } from '../src/lib/rift.js';
import { verifyDone, openTag } from '../functions/_shared/short.js';

const U = '0x86d526d6624AbC0178cF7296cD538Ecc080A95F1';
const R = 'bc1qar0srrr7xfkvy5l643lydnw9re59gtzzwf5mdq';
const BTC = { id: 'BTC.BTC', chain: 'BTC', symbol: 'BTC' }, ETH = { id: 'ETH.ETH', chain: 'ETH', symbol: 'ETH' };
const USDC = { id: 'ETH.USDC-0XA0B86991C6218B36C1D19D4A2E9EB0CE3606EB48', chain: 'ETH', symbol: 'USDC', address: '0xa0b86991c6218b36c1d19d4a2e9eb0ce3606eb48' };
const QID = '01a0e938-82cb-72c2-9e28-109d455c5267', OID = '01a0e938-96a9-7d92-a5cb-bab585c2fc47';
const quote = { id: QID, from: 'bitcoin.btc', to: 'ethereum.eth', amount_in: '0.1', estimated_amount_out: '3.261168168411266992', route: [{ type: 'venue', venue: 'rift_otc' }], integrator_fee_bps: null };
const order = (b) => ({ id: OID, quote_id: b.quote_id, from: 'bitcoin.btc', to: 'ethereum.eth', amount_in: '0.1', deposit_address: 'bc1qxy2kgdygjrsqtzq2n0yrf2493p83kkfjhx0wlh', to_address: b.to_address, refund_address: b.refund_address, status: 'awaiting_deposit', integrator_fee_bps: null, integrator_fee_recipient: null, merit_open: 'A'.repeat(24) });
const mock = (handler) => vi.stubGlobal('fetch', async (url, opt = {}) => {
  const body = opt.body ? JSON.parse(opt.body) : null;
  const r = handler(String(url), body);
  return { ok: !r?.__status, status: r?.__status || 200, json: async () => r };
});
const rift = (edit = (o) => o, q = quote) => mock((u, b) => (u.endsWith('/quote') ? q : u.endsWith('/order') ? edit(order(b)) : {}));
const open = () => riftOpen({ from: BTC, to: ETH, amount: '0.1', dest: U, refundAddr: R });
beforeEach(() => vi.unstubAllGlobals());

describe('Rift assets', () => {
  test('native coins and EVM tokens by contract', () => {
    expect(riftAsset(BTC)).toBe('bitcoin.btc');
    expect(riftAsset(ETH)).toBe('ethereum.eth');
    expect(riftAsset({ chain: 'BSC', symbol: 'BNB' })).toBe('bsc.bnb');
    expect(riftAsset(USDC)).toBe('ethereum.0xa0b86991c6218b36c1d19d4a2e9eb0ce3606eb48');
    expect(riftAsset({ chain: 'SOL', symbol: 'USDC', address: 'EPjFWdd5AufqSSqeM2qN1xzybapC8G4wEGGkZwyTDt1v' })).toBe('solana.usdc');
  });
  test('unknown chains, unknown Solana mints and lookalike natives are not used', () => {
    expect(riftAsset({ chain: 'XRP', symbol: 'XRP' })).toBe(null);
    expect(riftAsset({ chain: 'SOL', symbol: 'USDC', address: 'fakemint1111111111111111111111111111111111' })).toBe(null);
    expect(riftAsset({ chain: 'ETH', symbol: 'BTC' })).toBe(null);
    expect(riftPair(BTC, BTC)).toBe(null);
  });
  test('amounts are converted without floats', () => {
    expect(to1e8('3.261168168411266992')).toBe('326116816');
    expect(to1e8('12')).toBe('1200000000');
    expect(to1e8('abc')).toBe('0');
  });
});

describe('Rift quote', () => {
  test('a priced quote', async () => { rift(); await expect(riftQuote({ from: BTC, to: ETH, amount: '0.1' })).resolves.toMatchObject({ source: 'rift', expected_amount_out: '326116816' }); });
  test('a quote carrying a fee is refused', async () => { rift(undefined, { ...quote, integrator_fee_bps: 50 }); await expect(riftQuote({ from: BTC, to: ETH, amount: '0.1' })).rejects.toThrow(/fee/); });
  test('a price for another coin is never shown', async () => { rift(undefined, { ...quote, to: 'ethereum.weth' }); await expect(riftQuote({ from: BTC, to: ETH, amount: '0.1' })).rejects.toMatchObject({ unsupported: true }); });
  test('a refused pair shows as no route', async () => { mock(() => ({ __status: 422, error: 'no venue can fill this pair' })); await expect(riftQuote({ from: BTC, to: ETH, amount: '0.1' })).rejects.toMatchObject({ unsupported: true }); });
});

describe('Rift order', () => {
  test('full echo passes and keeps the open tag', async () => { rift(); await expect(open()).resolves.toMatchObject({ source: 'rift', id: OID, openTag: 'A'.repeat(24), expectedOut: 3.26116816 }); });
  test('other recipient is blocked', async () => { rift((o) => ({ ...o, to_address: '0xEVIL' })); await expect(open()).rejects.toThrow(/Security/); });
  test('other refund address is blocked', async () => { rift((o) => ({ ...o, refund_address: 'bc1qevil' })); await expect(open()).rejects.toThrow(/refund/); });
  test('missing refund address is blocked', async () => { rift((o) => ({ ...o, refund_address: null })); await expect(open()).rejects.toThrow(/refund/); });
  test('other payout coin is blocked', async () => { rift((o) => ({ ...o, to: 'ethereum.usdt' })); await expect(open()).rejects.toThrow(/coins/); });
  test('other amount is blocked', async () => { rift((o) => ({ ...o, amount_in: '0.2' })); await expect(open()).rejects.toThrow(/amount/); });
  test('an order from another quote is blocked', async () => { rift((o) => ({ ...o, quote_id: '00000000-0000-0000-0000-000000000000' })); await expect(open()).rejects.toThrow(/quote/); });
  test('an added fee is blocked', async () => { rift((o) => ({ ...o, integrator_fee_bps: 30, integrator_fee_recipient: '0xEVIL' })); await expect(open()).rejects.toThrow(/fee/); });
  test('a quote for another coin is blocked before any order', async () => {
    let ordered = false;
    mock((u, b) => (u.endsWith('/quote') ? { ...quote, to: 'ethereum.usdt' } : (ordered = true, order(b))));
    await expect(open()).rejects.toThrow(/coins/);
    expect(ordered).toBe(false);
  });
  test('a missing deposit address is blocked', async () => { rift((o) => ({ ...o, deposit_address: '' })); await expect(open()).rejects.toThrow(/deposit address/); });
  test('a deposit address that is not a Bitcoin address is blocked', async () => { rift((o) => ({ ...o, deposit_address: '0x86d526d6624AbC0178cF7296cD538Ecc080A95F1' })); await expect(open()).rejects.toThrow(/deposit address/); });
  test('a deposit address with a broken checksum is blocked', async () => { rift((o) => ({ ...o, deposit_address: 'bc1qxy2kgdygjrsqtzq2n0yrf2493p83kkfjhx0wlj' })); await expect(open()).rejects.toThrow(/deposit address/); });
  test('the user\'s own refund address is never shown as the deposit address', async () => { rift((o) => ({ ...o, deposit_address: R })); await expect(open()).rejects.toThrow(/deposit address/); });
});

describe('Rift asset echo', () => {
  const ARB_USDT = { chain: 'ARB', symbol: 'USDT', address: '0xfd086bc7cd5c481dcc9c85ebe478a1c0b69fcbb9' };
  test('a token may come back under Rift\'s own symbol on the same chain', () => {
    expect(riftEchoOk('arbitrum.usdt0', riftAsset(ARB_USDT), ARB_USDT)).toBe(true);
    expect(riftEchoOk('ethereum.usdc', riftAsset(USDC), USDC)).toBe(true);
  });
  test('another chain, or a token turned into the native coin, is refused', () => {
    expect(riftEchoOk('base.usdc', riftAsset(USDC), USDC)).toBe(false);
    expect(riftEchoOk('ethereum.eth', riftAsset(USDC), USDC)).toBe(false);
    expect(riftEchoOk('arbitrum.eth', riftAsset(ARB_USDT), ARB_USDT)).toBe(false);
  });
  test('a native coin must come back exactly', () => {
    expect(riftEchoOk('ethereum.eth', 'ethereum.eth', ETH)).toBe(true);
    expect(riftEchoOk('ethereum.weth', 'ethereum.eth', ETH)).toBe(false);
  });
});

describe('Rift status', () => {
  const st = (o) => { mock(() => ({ id: OID, ...o })); return riftStatus(OID); };
  test('delivered', async () => { await expect(st({ status: 'delivered', deposit_tx: 'a'.repeat(64), payout_tx: '0x' + 'b'.repeat(64), amount_out: '3.2' })).resolves.toMatchObject({ status: 'success', outAmount: 3.2 }); });
  test('refunded', async () => { await expect(st({ status: 'refunded', deposit_tx: 'a'.repeat(64) })).resolves.toMatchObject({ status: 'refund' }); });
  test('frozen is shown as under review', async () => { await expect(st({ status: 'frozen', deposit_tx: 'a'.repeat(64) })).resolves.toMatchObject({ failed: true, review: true }); });
  test('nothing deposited yet', async () => { await expect(st({ status: 'awaiting_deposit' })).resolves.toBe(null); });
  test('a malformed id is never asked', async () => { await expect(riftStatus('../orders')).resolves.toBe(null); });
  test('a malformed transaction id is dropped', async () => { await expect(st({ status: 'delivered', deposit_tx: 'javascript:alert(1)', payout_tx: '../../x' })).resolves.toMatchObject({ in: [{ txID: '' }], out: [{ txID: '' }] }); });
});

describe('Rift Bitcoin payout seen before Rift reports it', () => {
  const DEST = 'bc1qzauv0vmswr056y3kz848hjcvzjktyfdss906kl';
  const PAY = '791d726e108893703a3794186db612cea3268adf6d1e7c96c6a311f0a47e1906';
  const since = Date.UTC(2026, 11, 13, 12, 19);
  const watch = { to: BTC, dest: DEST, expectedOut: 0.000302, since };
  const tx = (o) => ({ txid: PAY, status: { confirmed: false }, vout: [{ scriptpubkey_address: DEST, value: 30177 }, { scriptpubkey_address: 'bc1qchange', value: 5000 }], ...o });
  const both = (order, txs) => mock((u) => (u.includes('mempool.space') ? txs : { id: OID, ...order }));
  const executing = { status: 'executing', deposit_tx: '0x' + 'a'.repeat(64), payout_tx: null };
  test('an unconfirmed payment of the quoted amount shows as payout sent', async () => {
    both(executing, [tx()]);
    await expect(riftStatus(OID, watch)).resolves.toMatchObject({ status: 'pending', sending: true, out: [{ txID: PAY }] });
  });
  test('a payment far from the quoted amount is ignored', async () => {
    both(executing, [tx({ vout: [{ scriptpubkey_address: DEST, value: 20000 }] })]);
    await expect(riftStatus(OID, watch)).resolves.toMatchObject({ out: [{ txID: '' }] });
  });
  test('a confirmed payment from before the order is ignored', async () => {
    both(executing, [tx({ status: { confirmed: true, block_time: since / 1000 - 3600 } })]);
    await expect(riftStatus(OID, watch)).resolves.toMatchObject({ out: [{ txID: '' }] });
  });
  test('never counts as done: only Rift can say delivered', async () => {
    both(executing, [tx({ status: { confirmed: true, block_time: since / 1000 + 600 } })]);
    const r = await riftStatus(OID, watch);
    expect(r.status).toBe('pending');
  });
  test('not looked up for other chains or a bad address', async () => {
    const seen = [];
    mock((u) => { seen.push(u); return { id: OID, ...executing }; });
    await riftStatus(OID, { ...watch, to: ETH });
    await riftStatus(OID, { ...watch, dest: 'bc1q/../x' });
    expect(seen.some((u) => u.includes('mempool.space'))).toBe(false);
  });
  test('the payout Rift reports while still executing is shown', async () => {
    both({ ...executing, payout_tx: PAY }, []);
    await expect(riftStatus(OID)).resolves.toMatchObject({ out: [{ txID: PAY }] });
  });
});

describe('Rift in the proxy', () => {
  const env = { TRACK_SECRET: 'test-secret', RIFT_API_KEY: 'rift-key' };
  const call = async (path, { method = 'POST', body = {}, e = env } = {}) => {
    const { onRequest } = await import('../functions/api/[[path]].js');
    globalThis.caches = { default: { match: async () => undefined, put: async () => {} } };
    const seen = [];
    vi.stubGlobal('fetch', vi.fn(async (u, init) => { seen.push({ u, init }); return new Response(JSON.stringify({ id: OID, deposit_address: 'bc1qdep' }), { status: 200, headers: { 'content-type': 'application/json' } }); }));
    const request = new Request(`https://meritswap.com/api/rift/${path}`, { method, headers: { 'content-type': 'application/json', 'cf-connecting-ip': '198.51.100.11' }, body: method === 'POST' ? JSON.stringify(body) : undefined });
    const res = await onRequest({ request, env: e, params: { path: ['rift', ...path.split('/')] }, waitUntil: () => {} });
    return { res, seen };
  };
  test('a quote goes out with Merit\'s key in the header', async () => {
    const { res, seen } = await call('quote', { body: { from: 'bitcoin.btc', to: 'ethereum.eth', amount_in: '0.1' } });
    expect(res.status).toBe(200);
    expect(seen[0].u).toBe('https://api.rift.trade/quote');
    expect(seen[0].init.headers['x-api-key']).toBe('rift-key');
  });
  test('a fee or another integrator from outside is refused', async () => {
    for (const extra of [{ integrator_fee_bps: 50, integrator_fee_recipient: U }, { integrator_id: 'otherapp' }]) {
      const { res, seen } = await call('quote', { body: { from: 'bitcoin.btc', to: 'ethereum.eth', amount_in: '0.1', ...extra } });
      expect(res.status).toBe(403);
      expect(seen.length).toBe(0);
    }
  });
  test('a new order gets Merit\'s open tag for that order only', async () => {
    const { res } = await call('order', { body: { quote_id: QID, to_address: U, refund_address: R } });
    expect((await res.json()).merit_open).toBe(await openTag(env, 'rift', OID));
  });
  test('the order list, other paths and wrong methods are refused', async () => {
    expect((await call('order', { method: 'GET' })).res.status).toBe(404);
    expect((await call('quote', { method: 'GET' })).res.status).toBe(404);
    expect((await call(`order/${OID}`, { method: 'POST' })).res.status).toBe(404);
    expect((await call('health', { method: 'GET' })).res.status).toBe(404);
  });
  test('without a key nothing is sent to Rift', async () => {
    const { res, seen } = await call('quote', { body: { from: 'bitcoin.btc', to: 'ethereum.eth', amount_in: '0.1' }, e: { TRACK_SECRET: 'test-secret' } });
    expect(res.status).toBe(503);
    expect(seen.length).toBe(0);
  });
});

describe('Rift swaps in the volume', () => {
  const env = { TRACK_SECRET: 'test-secret', RIFT_API_KEY: 'rift-key' };
  const rec = async (tag) => ({ s: 'rift', i: OID, a: 'bc1qdep', d: U, n: '0.1', f: { id: 'BTC.BTC', symbol: 'BTC', chain: 'BTC' }, t: { id: 'ETH.ETH', symbol: 'ETH', chain: 'ETH' }, x: tag === undefined ? await openTag(env, 'rift', OID) : tag });
  const delivered = { id: OID, integrator_id: 'meritswap', integrator_fee_bps: null, status: 'delivered', from: 'bitcoin.btc', to: 'ethereum.eth', amount_in: '0.1', amount_out: '3.2', deposit_address: 'bc1qdep', deposit_tx: 'a'.repeat(64), payout_tx: '0x' + 'b'.repeat(64) };
  afterEach(() => vi.unstubAllGlobals());
  test('an order Merit opened counts, valued by Rift in USDC', async () => {
    mock((u) => (u.endsWith('/quote') ? { estimated_amount_out: '9500.5' } : delivered));
    await expect(verifyDone(await rec(), env)).resolves.toMatchObject({ ok: true, usd: 9500.5, ref: `rift:${OID}` });
  });
  test('a stablecoin side gives the value directly', async () => {
    mock(() => ({ ...delivered, from: 'ethereum.usdc', amount_in: '1000' }));
    await expect(verifyDone(await rec(), env)).resolves.toMatchObject({ ok: true, usd: 1000 });
  });
  test('an order without Merit\'s open tag never counts', async () => {
    mock(() => delivered);
    await expect(verifyDone(await rec('B'.repeat(24)), env)).resolves.toBe(null);
    await expect(verifyDone(await rec(null), env)).resolves.toBe(null);
  });
  test("an order under another integrator, or carrying more than an API app's 1% fee, never counts", async () => {
    mock(() => ({ ...delivered, integrator_id: 'otherapp' }));
    await expect(verifyDone(await rec(), env)).resolves.toBe(null);
    mock(() => ({ ...delivered, integrator_fee_bps: 101 }));
    await expect(verifyDone(await rec(), env)).resolves.toBe(null);
    mock(() => ({ ...delivered, integrator_fee_bps: 50 }));
    await expect(verifyDone(await rec(), env)).resolves.toMatchObject({ ok: true });
  });
  test('an order paid into another address, or not delivered, never counts', async () => {
    mock(() => ({ ...delivered, deposit_address: 'bc1qother' }));
    await expect(verifyDone(await rec(), env)).resolves.toBe(null);
    mock(() => ({ ...delivered, status: 'executing' }));
    await expect(verifyDone(await rec(), env)).resolves.toBe(null);
  });
});
