// Answers made by functions carry security headers; swap records hold only address characters; upstream pages never
// go out as HTML on meritswap.com.
import { describe, test, expect, vi, afterEach } from 'vitest';
import { parseTrack } from '../functions/_shared/short.js';
import { onRequest as apiMiddleware } from '../functions/api/_middleware.js';
import { encodeTrack } from '../src/lib/track.js';

afterEach(() => vi.unstubAllGlobals());
const ETH = { id: 'ETH.ETH', symbol: 'ETH', chain: 'ETH' };
const rec = (over) => encodeTrack({ source: 'relay', address: '0x7d58837b8DCe7E7B439B6666b3C500F147EE17c6', dest: '0x8e7fbdc81f6672c3574ba7b62a377ce3179a86d4', amount: '1', from: ETH, to: ETH, ...over });

describe('swap records', () => {
  test('real address formats are kept', () => {
    for (const dest of ['bc1qar0srrr7xfkvy5l643lydnw9re59gtzzwf5mdq', 'bitcoincash:qpm2qsznhks23z7629mms6s4cwef74vcwvy22gdx6a', 'merit-user.near', '7EcDhSYGxXyscszYEp35KHN8vvw3svAuLKTzXwCFLtV', 'rLHzPsX6oXkzU2qL12kHCH8G8cnZv1rBJh'])
      expect(parseTrack(rec({ dest }))?.d).toBe(dest);
  });
  test('markup or spaces in an address are refused', () => {
    for (const bad of ['<svg/onload=alert(1)>', '0x1111 1111', 'a"b', "javascript:alert('x')"]) {
      expect(parseTrack(rec({ dest: bad }))).toBe(null);
      expect(parseTrack(rec({ address: bad }))).toBe(null);
      expect(parseTrack(rec({ refundAddr: bad }))).toBe(null);
    }
  });
});

describe('/api/* security headers', () => {
  const run = (res) => apiMiddleware({ next: async () => res });
  test('added to a function\'s answer', async () => {
    const r = await run(new Response('{"a":1}', { status: 418, headers: { 'content-type': 'application/json', 'access-control-allow-origin': '*' } }));
    expect(r.status).toBe(418);
    expect(r.headers.get('x-content-type-options')).toBe('nosniff');
    expect(r.headers.get('content-security-policy')).toMatch(/default-src 'none'/);
    expect(r.headers.get('x-frame-options')).toBe('DENY');
    expect(r.headers.get('access-control-allow-origin')).toBe('*');
    expect(await r.json()).toEqual({ a: 1 });
  });
  test('a page that already has its own policy keeps it', async () => {
    const r = await run(new Response('<p>x</p>', { headers: { 'content-security-policy': "default-src 'self'" } }));
    expect(r.headers.get('content-security-policy')).toBe("default-src 'self'");
  });
});

describe('proxy', () => {
  test('an upstream HTML page goes out as plain text', async () => {
    const { onRequest } = await import('../functions/api/[[path]].js');
    globalThis.caches = { default: { match: async () => undefined, put: async () => {} } };
    vi.stubGlobal('fetch', vi.fn(async () => new Response('<html><script>alert(1)</script></html>', { status: 404, headers: { 'content-type': 'text/html' } })));
    const request = new Request('https://meritswap.com/api/thornode/thorchain/lastblock', { headers: { 'cf-connecting-ip': '198.51.100.201' } });
    const res = await onRequest({ request, env: {}, params: { path: ['thornode', 'thorchain', 'lastblock'] }, waitUntil: () => {} });
    expect(res.headers.get('content-type')).toBe('text/plain; charset=utf-8');
  });
});
