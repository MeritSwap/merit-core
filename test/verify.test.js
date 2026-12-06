// THORChain vault addresses must be confirmed by two different operators (two different hosts).
import { describe, test, expect, beforeEach, vi } from 'vitest';
import { verifyThorAddress } from '../src/lib/verify.js';

const V = [{ status: 'ActiveVault', addresses: [{ chain: 'BTC', address: 'bc1qvault' }], routers: [] }];
const setup = ({ liquifyUp = true, hostA = '', hostB = 'thorchain-thornode-lb-1.thorwallet.org', vaultB = V } = {}) =>
  vi.stubGlobal('fetch', async (url) => {
    url = String(url);
    const res = (data, host) => ({ ok: true, headers: { get: (k) => (k === 'x-upstream' ? host : null) }, json: async () => data });
    if (url.startsWith('https://gateway.liquify.com')) { if (!liquifyUp) throw new Error('down'); return res(V, null); }
    if (url.startsWith('/api/thornode2')) return res(vaultB, hostB);
    if (url.startsWith('/api/thornode')) return res(V, hostA);
    throw new Error('unexpected ' + url);
  });
const run = () => verifyThorAddress({ chain: 'BTC', address: 'bc1qvault' });
beforeEach(() => { vi.unstubAllGlobals(); vi.stubEnv('DEV', false); });

describe('two independent sources', () => {
  test('Liquify + THORWallet node: passes', async () => { setup(); await expect(run()).resolves.toBeUndefined(); });
  test('Liquify via proxy + THORWallet node: passes', async () => { setup({ liquifyUp: false, hostA: 'gateway.liquify.com' }); await expect(run()).resolves.toBeUndefined(); });
  test('both fell back to the same node: blocked', async () => {
    setup({ liquifyUp: false, hostA: 'thornode.thorchain.network', hostB: 'thornode.thorchain.network' });
    await expect(run()).rejects.toThrow(/Security/);
  });
  test('second source host unknown: blocked', async () => { setup({ hostB: '' }); await expect(run()).rejects.toThrow(/Security/); });
  test('second source is Liquify too: blocked', async () => { setup({ hostB: 'gateway.liquify.com' }); await expect(run()).rejects.toThrow(/Security/); });
  test('address missing at the second source: blocked', async () => { setup({ vaultB: [] }); await expect(run()).rejects.toThrow(/Security/); });
});
