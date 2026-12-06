// /swap/<a>-to-<b>: adds the live price summary to the prebuilt HTML page (on the server, with a 20-minute cache).
// If prices can't be fetched the page is served as is; the swap screen fetches live prices in the browser anyway.
import { parsePair, pairDescLive } from '../../src/lib/pairs.js'
import { pairSnapshot, snapshotHtml } from '../_shared/pairquote.js'
import { snapView } from '../../src/lib/pairs.js'

const TTL = 20 * 60
const num = (x) => Number(x).toLocaleString('en-US', { maximumFractionDigits: x >= 100 ? 2 : x >= 1 ? 4 : 6 })

async function cachedSnapshot(env, p, waitUntil, origin) {
  const cache = caches.default
  const key = new Request(`${origin}/__pairsnap/${p.slug}`)
  const hit = await cache.match(key)
  if (hit) return hit.json()
  const job = pairSnapshot(env, p.a, p.b).then(async (s) => {
    await cache.put(key, new Response(JSON.stringify(s), { headers: { 'content-type': 'application/json', 'cache-control': `public, max-age=${TTL}` } }))
    return s
  })
  waitUntil(job.catch(() => {}))
  // The first visit waits at most 2.5 seconds; if it's not ready the page goes out without the summary and it's ready next time
  return Promise.race([job, new Promise((r) => setTimeout(() => r(null), 2500))]).catch(() => null)
}

export async function onRequestGet({ request, env, params, next, waitUntil }) {
  const p = parsePair(String(params.slug || ''))
  let res = await next()
  // A valid pair without a prebuilt page (e.g. /swap/atom-to-doge): the swap screen opens.
  // Invalid pairs return the 404 as is (the home page used to come back with 200: Google calls that a "soft 404").
  if (res.status === 404 && p) {
    res = await env.ASSETS.fetch(new Request(new URL('/swap', request.url), request))
    return new Response(res.body, { status: 200, headers: res.headers })
  }
  // Monero pairs are Private mode only: the server's THORChain/Maya/NEAR price summary doesn't apply to them
  if (!p || p.priv || !res.ok || !(res.headers.get('content-type') || '').includes('text/html')) return res
  const s = await cachedSnapshot(env, p, waitUntil, new URL(request.url).origin).catch(() => null)
  if (!s) return res
  const v = snapView(s)
  const desc = pairDescLive(p, num(v.rate))
  let html = await res.text()
  html = html
    .replace('<!--pair-live-->', snapshotHtml(s, p.from, p.to))
    .replace(/(<meta name="description" content=")[^"]*"/, (_, a) => `${a}${desc.replace(/"/g, '&quot;')}"`)
    .replace('</head>', `<script type="application/json" id="pair-snap">${JSON.stringify(s).replace(/</g, '\\u003c')}</script>\n</head>`)
  const h = new Headers(res.headers)
  h.delete('content-length'); h.delete('etag')
  h.set('cache-control', 'public, max-age=0, must-revalidate')
  return new Response(html, { status: 200, headers: h })
}
