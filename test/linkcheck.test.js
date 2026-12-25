// Tracking links opened from elsewhere: the deposit address must be confirmed by the route before it's shown.
import { describe, test, expect, vi, afterEach } from 'vitest';
import { verifyLink } from '../src/lib/linkcheck.js';

const DEST = '0x8e7fbdc81f6672c3574ba7b62a377ce3179a86d4', EVIL = '0x1111111111111111111111111111111111111111';
const DEP = '0x7d58837b8DCe7E7B439B6666b3C500F147EE17c6';
const ETH = { id: 'ETH.ETH', symbol: 'ETH', chain: 'ETH' };
const link = (over = {}) => ({ source: 'near', address: DEP, dest: DEST, refundAddr: DEST, amount: '0.5', from: ETH, to: ETH, ...over });
const stub = (routes) => vi.stubGlobal('fetch', async (url) => {
  const u = String(url);
  for (const [re, status, body] of routes) if (re.test(u)) return { status, ok: status < 300, json: async () => body };
  return { status: 500, ok: false, json: async () => ({}) };
});
const tokens = [/v0\/tokens/, 200, [{ blockchain: 'eth', symbol: 'ETH', assetId: 'nep141:eth.omft.near', decimals: 18 }]];
const nearSt = (rec, dep = DEP) => [/v0\/status/, 200, { status: 'PENDING_DEPOSIT', quoteResponse: { quote: { depositAddress: dep }, quoteRequest: { recipient: rec, refundTo: DEST, originAsset: 'nep141:eth.omft.near', destinationAsset: 'nep141:eth.omft.near' } } }];
afterEach(() => vi.unstubAllGlobals());

describe('verifyLink', () => {
  test('NEAR: unknown deposit address is fake', async () => { stub([tokens, [/v0\/status/, 404, {}]]); expect(await verifyLink(link())).toBe(false); });
  test('NEAR: a different recipient is fake', async () => { stub([tokens, nearSt(EVIL)]); expect(await verifyLink(link())).toBe(false); });
  test('NEAR: a different deposit address is fake', async () => { stub([tokens, nearSt(DEST, EVIL)]); expect(await verifyLink(link())).toBe(false); });
  test('NEAR: a different coin is fake', async () => {
    const both = [/v0\/tokens/, 200, [...tokens[2], { blockchain: 'eth', symbol: 'USDC', contractAddress: '0xa0b8', assetId: 'nep141:eth-0xa0b8.omft.near', decimals: 6 }]];
    stub([both, nearSt(DEST)]);
    expect(await verifyLink(link({ from: { id: 'ETH.USDC', symbol: 'USDC', chain: 'ETH', address: '0xa0b8' } }))).toBe(false);
  });
  test('NEAR: the real swap is confirmed', async () => { stub([tokens, nearSt(DEST)]); expect(await verifyLink(link())).toBe(true); });
  test('NEAR: no answer is not a confirmation', async () => { stub([tokens]); expect(await verifyLink(link())).toBe(null); });
  test('Relay and BOB: a link without Merit\'s seal is not real', async () => {
    stub([]);
    expect(await verifyLink(link({ source: 'relay' }))).toBe(false);
    expect(await verifyLink(link({ source: 'bob' }))).toBe(false);
    expect(await verifyLink(link({ source: 'relay', seal: 'too-short' }))).toBe(false);
  });
  test('Relay and BOB: the server decides whether the seal covers these addresses', async () => {
    const seal = 'A'.repeat(24);
    stub([[/\/api\/seal$/, 200, { ok: true }]]);
    expect(await verifyLink(link({ source: 'relay', seal }))).toBe(true);
    stub([[/\/api\/seal$/, 200, { ok: false }]]);
    expect(await verifyLink(link({ source: 'bob', seal }))).toBe(false);
    stub([]);
    expect(await verifyLink(link({ source: 'relay', seal }))).toBe(null);
  });
  test('a route that never shows a deposit address to pay (Maya) is not real', async () => {
    stub([]);
    expect(await verifyLink(link({ source: 'maya' }))).toBe(false);
  });
  test('Houdini: order must pay the link\'s recipient', async () => {
    stub([[/orders\/abcdef12/, 200, { depositAddress: DEP, receiverAddress: EVIL }]]);
    expect(await verifyLink(link({ source: 'houdini', id: 'abcdef12' }))).toBe(false);
    stub([[/orders\/abcdef12/, 200, { depositAddress: DEP, receiverAddress: DEST, refundAddress: DEST }]]);
    expect(await verifyLink(link({ source: 'houdini', id: 'abcdef12' }))).toBe(true);
    stub([[/orders\//, 404, {}]]);
    expect(await verifyLink(link({ source: 'houdini', id: 'abcdef12' }))).toBe(false);
  });
  test('Layerswap: recipient and deposit address must match', async () => {
    const id = '123e4567-e89b-12d3-a456-426614174000';
    stub([[/swaps\//, 200, { data: { swap: { destination_address: DEST }, deposit_actions: [{ to_address: EVIL }] } }]]);
    expect(await verifyLink(link({ source: 'layerswap', id }))).toBe(false);
    stub([[/swaps\//, 200, { data: { swap: { destination_address: DEST, refund_address: DEST }, deposit_actions: [{ to_address: DEP }] } }]]);
    expect(await verifyLink(link({ source: 'layerswap', id }))).toBe(true);
    stub([[/swaps\//, 200, { data: { swap: { destination_address: DEST } } }]]);
    expect(await verifyLink(link({ source: 'layerswap', id }))).toBe(null);
  });
  test('THORChain: a vault that is active but not the one offered now is confirmed, any other address is fake', async () => {
    const th = link({ source: 'thorchain', address: 'bc1qvaulttwo', from: { id: 'BTC.BTC', symbol: 'BTC', chain: 'BTC' }, reference: '12345' });
    const pre = (dest) => [/preflight$/, 200, { data: { inbound_address: 'bc1qvaultone', memo: `=:e:${dest}:1/1/0:merit:0` } }];
    const vaults = (...list) => list.map((address) => ({ status: 'ActiveVault', addresses: [{ chain: 'BTC', address }] }));
    const net = (dest, one, two) => vi.stubGlobal('fetch', async (url) => {
      const u = String(url), host = u.includes('/api/thornode2/') ? 'second.example' : '';
      const body = u.endsWith('/preflight') ? pre(dest)[2] : host ? two : one;
      return { status: body ? 200 : 500, ok: !!body, headers: { get: () => host }, json: async () => body || {} };
    });
    net(DEST, vaults('bc1qvaultone', 'bc1qvaulttwo'), vaults('bc1qvaultone', 'bc1qvaulttwo')); expect(await verifyLink(th)).toBe(true);
    net(DEST, vaults('bc1qvaultone', 'bc1qvaulttwo'), vaults('bc1qvaultone')); expect(await verifyLink(th)).toBe(false);
    net(DEST, vaults('bc1qvaultone'), vaults('bc1qvaultone')); expect(await verifyLink(th)).toBe(false);
    net(EVIL, vaults('bc1qvaultone', 'bc1qvaulttwo'), vaults('bc1qvaultone', 'bc1qvaulttwo')); expect(await verifyLink(th)).toBe(false);
    net(DEST, vaults('bc1qvaultone', 'bc1qvaulttwo'), null); expect(await verifyLink(th)).toBe(null);
  });
  test('THORChain: the registered memo must pay the link\'s recipient', async () => {
    const th = (over) => link({ source: 'thorchain', address: 'bc1qvault', from: { id: 'BTC.BTC', symbol: 'BTC', chain: 'BTC' }, reference: '12345', ...over });
    stub([[/preflight/, 200, { data: { inbound_address: 'bc1qvault', memo: `=:ETH.ETH:${EVIL}:0` } }]]);
    expect(await verifyLink(th())).toBe(false);
    stub([[/preflight/, 200, { data: { inbound_address: 'bc1qvault', memo: `=:ETH.ETH:${DEST}:0` } }]]);
    expect(await verifyLink(th())).toBe(true);
    stub([[/preflight/, 200, { data: { inbound_address: 'bc1qother', memo: `=:ETH.ETH:${DEST}:0` } }]]);
    expect(await verifyLink(th())).toBe(null); // the vault lists can't be read here
    expect(await verifyLink(th({ reference: undefined }))).toBe(false);
  });
  test('NEAR: a refund address that isn\'t the link\'s is fake, and a link must name it', async () => {
    stub([tokens, nearSt(DEST)]);
    expect(await verifyLink(link({ refundAddr: EVIL }))).toBe(false);
    expect(await verifyLink(link({ refundAddr: '' }))).toBe(false);
  });
  test('NEAR limit order: the refund address must match too', async () => {
    const ord = (refundTo) => [/v0\/orders\/order_abc123/, 200, { data: { attributes: { depositAddress: DEP, recipient: DEST, refundTo } } }];
    stub([ord(EVIL)]);
    expect(await verifyLink(link({ kind: 'limit', id: 'order_abc123' }))).toBe(false);
    stub([ord(DEST)]);
    expect(await verifyLink(link({ kind: 'limit', id: 'order_abc123' }))).toBe(true);
    expect(await verifyLink(link({ kind: 'limit', id: 'order_abc123', refundAddr: '' }))).toBe(false);
  });
  test('Houdini and Layerswap: a different refund address is fake, a missing one isn\'t confirmed', async () => {
    stub([[/orders\/abcdef12/, 200, { depositAddress: DEP, receiverAddress: DEST, refundAddress: EVIL }]]);
    expect(await verifyLink(link({ source: 'houdini', id: 'abcdef12' }))).toBe(false);
    stub([[/orders\/abcdef12/, 200, { depositAddress: DEP, receiverAddress: DEST }]]);
    expect(await verifyLink(link({ source: 'houdini', id: 'abcdef12' }))).toBe(null);
    expect(await verifyLink(link({ source: 'houdini', id: 'abcdef12', refundAddr: '' }))).toBe(true);
    const id = '123e4567-e89b-12d3-a456-426614174000';
    stub([[/swaps\//, 200, { data: { swap: { destination_address: DEST, refund_address: EVIL }, deposit_actions: [{ to_address: DEP }] } }]]);
    expect(await verifyLink(link({ source: 'layerswap', id }))).toBe(false);
  });

  test('a link without an address or recipient is fake', async () => { expect(await verifyLink(link({ dest: '' }))).toBe(false); });
});
