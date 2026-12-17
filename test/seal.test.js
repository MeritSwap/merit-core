// Seals: a tracking link opened in another browser is only payable if Merit's server sealed its deposit address to
// the recipient it shows when the route opened it (Relay, BOB Gateway).
import { describe, test, expect, vi, afterEach } from 'vitest';
import { sealOf, sealOk, canonAddr, bobQuoteMark } from '../functions/_shared/short.js';
import { onRequestPost as sealPost } from '../functions/api/seal.js';
import { verifyLink } from '../src/lib/linkcheck.js';
import { encodeTrack, decodeTrack } from '../src/lib/track.js';

const env = { TRACK_SECRET: 'test-secret' };
const DEP = '0x7d58837b8DCe7E7B439B6666b3C500F147EE17c6';
const ME = '0x8e7fbdc81f6672c3574ba7b62a377ce3179a86d4', EVIL = '0x1111111111111111111111111111111111111111';
const BTC_REFUND = 'bc1qar0srrr7xfkvy5l643lydnw9re59gtzzwf5mdq';
let ip = 50;
afterEach(() => vi.unstubAllGlobals());

async function proxy(path, { method = 'GET', body, headers = {}, upstream }) {
  const { onRequest } = await import('../functions/api/[[path]].js');
  globalThis.caches = { default: { match: async () => undefined, put: async () => {} } };
  const seen = [];
  vi.stubGlobal('fetch', vi.fn(async (u, init) => { seen.push({ u: String(u), init }); return new Response(JSON.stringify(upstream), { status: 200, headers: { 'content-type': 'application/json' } }); }));
  const request = new Request(`https://meritswap.com/api/${path}`, { method, headers: { 'content-type': 'application/json', 'cf-connecting-ip': `198.51.100.${ip++}`, ...headers }, body: body === undefined ? undefined : JSON.stringify(body) });
  const res = await onRequest({ request, env, params: { path: path.split('?')[0].split('/') }, waitUntil: () => {} });
  return { j: await res.json(), seen };
}
const check = async (b) => (await (await sealPost({ request: new Request('https://meritswap.com/api/seal', { method: 'POST', headers: { 'cf-connecting-ip': '203.0.113.77' }, body: JSON.stringify(b) }), env })).json()).ok;

describe('seal', () => {
  test('covers exactly the deposit address, the recipient and the refund address', async () => {
    const z = await sealOf(env, 'relay', DEP, ME, ME);
    expect(z).toMatch(/^[A-Za-z0-9_-]{24}$/);
    expect(await sealOk(env, 'relay', DEP, ME, ME, z)).toBe(true);
    expect(await sealOk(env, 'relay', DEP, EVIL, ME, z)).toBe(false);
    expect(await sealOk(env, 'relay', EVIL, ME, ME, z)).toBe(false);
    expect(await sealOk(env, 'relay', DEP, ME, EVIL, z)).toBe(false);
    expect(await sealOk(env, 'bob', DEP, ME, ME, z)).toBe(false);
    expect(await sealOk({ TRACK_SECRET: 'other' }, 'relay', DEP, ME, ME, z)).toBe(false);
  });
  test('EVM and bech32 letter case doesn\'t matter; base58 case does', async () => {
    expect(canonAddr(DEP)).toBe(DEP.toLowerCase());
    expect(canonAddr(BTC_REFUND.toUpperCase())).toBe(BTC_REFUND);
    expect(canonAddr('7EcDhSYGxXyscszYEp35KHN8vvw3svAuLKTzXwCFLtV')).toBe('7EcDhSYGxXyscszYEp35KHN8vvw3svAuLKTzXwCFLtV');
    const z = await sealOf(env, 'relay', DEP, ME, ME);
    expect(await sealOk(env, 'relay', DEP.toLowerCase(), ME.toUpperCase().replace('0X', '0x'), ME, z)).toBe(true);
  });
  test('no secret, no seal', async () => {
    expect(await sealOf({}, 'relay', DEP, ME, ME)).toBe('');
    expect(await sealOk({}, 'relay', DEP, ME, ME, '')).toBe(false);
  });
});

describe('POST /api/seal', () => {
  test('answers whether the seal matches, and refuses junk', async () => {
    const z = await sealOf(env, 'relay', DEP, ME, ME);
    expect(await check({ r: 'relay', a: DEP, d: ME, f: ME, z })).toBe(true);
    expect(await check({ r: 'relay', a: DEP, d: EVIL, f: ME, z })).toBe(false);
    const bad = await sealPost({ request: new Request('https://meritswap.com/api/seal', { method: 'POST', body: JSON.stringify({ r: 'maya', a: DEP, d: ME, z }) }), env });
    expect(bad.status).toBe(400);
  });
});

describe('proxy seals what the route itself reported', () => {
  test('Relay: the deposit address with Relay\'s recipient and the refund address it was asked for', async () => {
    const { j } = await proxy('relay/quote/v2', { method: 'POST', body: { recipient: EVIL, refundTo: ME, referrer: 'meritswap.com' }, upstream: { steps: [{ depositAddress: DEP }], details: { recipient: ME } } });
    expect(await sealOk(env, 'relay', DEP, ME, ME, j.merit_seal)).toBe(true);
    // The recipient comes from Relay's answer, not from the request
    expect(await sealOk(env, 'relay', DEP, EVIL, ME, j.merit_seal)).toBe(false);
  });
  test('Relay: no deposit address, no seal', async () => {
    const { j } = await proxy('relay/quote/v2', { method: 'POST', body: { referrer: 'meritswap.com' }, upstream: { steps: [], details: { recipient: ME } } });
    expect(j.merit_seal).toBeUndefined();
  });
  test('BOB: a quote BOB gave is marked; an order opened with it is sealed to its recipient', async () => {
    const onramp = { recipient: ME, inputAmount: { amount: '100000' }, signedQuoteData: 'abc' };
    const q = await proxy('bob/v4/get-quote?amount=100000', { upstream: { onramp } });
    expect(q.j.merit_q).toBe(await bobQuoteMark(env, onramp));
    const o = await proxy('bob/v4/create-order', { method: 'POST', body: { onramp: q.j.onramp }, headers: { 'x-merit-q': q.j.merit_q }, upstream: { onramp: { order_id: 'order-1', address: 'bc1qdepositaddressxyz0000' } } });
    expect(await sealOk(env, 'bob', 'bc1qdepositaddressxyz0000', ME, '', o.j.merit_seal)).toBe(true);
    // The mark never goes to BOB
    expect(o.seen[0].init.headers['x-merit-q']).toBeUndefined();
  });
  test('BOB: a quote changed after BOB gave it (another recipient) is not sealed', async () => {
    const onramp = { recipient: ME, inputAmount: { amount: '100000' }, signedQuoteData: 'abc' };
    const mark = await bobQuoteMark(env, onramp);
    const o = await proxy('bob/v4/create-order', { method: 'POST', body: { onramp: { ...onramp, recipient: EVIL } }, headers: { 'x-merit-q': mark }, upstream: { onramp: { order_id: 'order-2', address: 'bc1qdepositaddressxyz0000' } } });
    expect(o.j.merit_seal).toBeUndefined();
    expect(o.j.merit_open).toMatch(/^[A-Za-z0-9_-]{24}$/);
    const none = await proxy('bob/v4/create-order', { method: 'POST', body: { onramp }, upstream: { onramp: { order_id: 'order-3', address: 'bc1qdepositaddressxyz0000' } } });
    expect(none.j.merit_seal).toBeUndefined();
  });
});

describe('a link changed to show the reader\'s own address is refused', () => {
  const ETH = { id: 'ETH.ETH', symbol: 'ETH', chain: 'ETH' }, BTC = { id: 'BTC.BTC', symbol: 'BTC', chain: 'BTC' };
  const viaServer = () => vi.stubGlobal('fetch', async (u, init) => {
    const res = await sealPost({ request: new Request('https://meritswap.com/api/seal', { method: 'POST', headers: { 'cf-connecting-ip': '203.0.113.88' }, body: init.body }), env });
    return { status: res.status, ok: res.ok, json: () => res.json() };
  });
  test('Relay', async () => {
    // The attacker opens a real swap that pays them, then puts the victim's address in the link
    const seal = await sealOf(env, 'relay', DEP, EVIL, EVIL);
    const real = { source: 'relay', address: DEP, dest: EVIL, refundAddr: EVIL, amount: '1', from: ETH, to: BTC, seal };
    viaServer();
    expect(await verifyLink(real)).toBe(true);
    const fake = decodeTrack(encodeTrack({ ...real, dest: ME }));
    expect(fake.seal).toBe(seal);
    expect(await verifyLink(fake)).toBe(false);
    expect(await verifyLink({ ...real, refundAddr: ME })).toBe(false);
  });
  test('BOB', async () => {
    const seal = await sealOf(env, 'bob', 'bc1qdepositaddressxyz0000', EVIL, '');
    const real = { source: 'bob', address: 'bc1qdepositaddressxyz0000', dest: EVIL, refundAddr: BTC_REFUND, amount: '0.01', from: BTC, to: ETH, seal };
    viaServer();
    expect(await verifyLink(real)).toBe(true);
    expect(await verifyLink({ ...real, dest: ME })).toBe(false);
  });
});

describe('BOB Gateway: the proxy\'s quote mark goes with the order and the seal comes back', () => {
  test('bobOpen', async () => {
    const { bobOpen } = await import('../src/lib/bob.js');
    const calls = [];
    vi.stubGlobal('fetch', async (u, init = {}) => {
      const url = String(u); calls.push({ url, init });
      let j;
      if (url.includes('get-quote')) j = { onramp: { recipient: ME, inputAmount: { amount: '1000000' }, outputAmount: { amount: '1000000000', usd: 1000 }, affiliates: [] }, merit_q: 'Q'.repeat(24) };
      else if (url.includes('create-order')) j = { onramp: { order_id: 'order-7', address: 'bc1qdepositaddressxyz0000' }, merit_open: 'O'.repeat(24), merit_seal: 'S'.repeat(24) };
      return { ok: true, status: 200, json: async () => j };
    });
    const ch = await bobOpen({ from: { id: 'BTC.BTC', chain: 'BTC' }, to: { id: 'ETH.USDC', chain: 'ETH', symbol: 'USDC', address: '0xa0b86991c6218b36c1d19d4a2e9eb0ce3606eb48' }, amount: '0.01', dest: ME, refundAddr: BTC_REFUND, slippageBps: 100 });
    expect(ch.seal).toBe('S'.repeat(24));
    expect(calls.find((c) => c.url.includes('create-order')).init.headers['x-merit-q']).toBe('Q'.repeat(24));
  });
});
