// /swap/<a>-to-<b>: adds the live price summary to the prebuilt HTML page (on the server, cached; see cachedSnapshot).
// If prices can't be fetched the page is served as is; the swap screen fetches live prices in the browser anyway.
import { parsePair, pairDescLive } from '../../src/lib/pairs.js'
import { pairSnapshot, marketSnapshot, snapshotHtml } from '../_shared/pairquote.js'
import { snapView } from '../../src/lib/pairs.js'

const TTL = 20 * 60          // a summary older than this is refreshed in the background
const KEEP = 6 * 60 * 60     // ...but still shown meanwhile, for up to 6 hours
const FIRST_WAIT = 300       // a visit with no summary in this data center waits at most this long (ms)
const num = (x) => Number(x).toLocaleString('en-US', { maximumFractionDigits: x >= 100 ? 2 : x >= 1 ? 4 : 6 })

// The page is never held back for prices: a cached summary is served at once (and refreshed in the background
// when it's older than TTL); with none cached, the page goes out without it unless prices arrive within FIRST_WAIT.
// (Waiting up to 2.5 s here used to put most pair-page visits at a 2.5 s time to first byte.)
async function cachedSnapshot(env, p, waitUntil, origin) {
  const cache = caches.default
  const key = new Request(`${origin}/__pairsnap/${p.slug}`)
  const refresh = () => {
    const job = (p.priv ? marketSnapshot : pairSnapshot)(env, p.a, p.b).then(async (s) => {
      await cache.put(key, new Response(JSON.stringify({ at: Date.now(), s }), { headers: { 'content-type': 'application/json', 'cache-control': `public, max-age=${KEEP}` } }))
      return s
    })
    waitUntil(job.catch(() => {}))
    return job
  }
  const hit = await cache.match(key).then((r) => r && r.json()).catch(() => null)
  if (hit && hit.s && hit.at) {
    if (Date.now() - hit.at > TTL * 1000) refresh()
    return hit.s
  }
  return Promise.race([refresh(), new Promise((r) => setTimeout(() => r(null), FIRST_WAIT))]).catch(() => null)
}

export async function onRequestGet({ request, env, params, next, waitUntil }) {
  const p = parsePair(String(params.slug || ''))
  let res = await next()
  // A valid pair without a prebuilt page (e.g. /swap/atom-to-doge): the swap screen opens.
  // Invalid pairs return the 404 as is (the home page used to come back with 200: Google calls that a "soft 404").
  if (res.status === 404 && p) {
    res = await env.ASSETS.fetch(new Request(new URL('/', request.url), request))
    return new Response(res.body, { status: 200, headers: res.headers })
  }
  // Monero pairs are Private mode only: they get a market-rate summary instead of route quotes (see marketSnapshot)
  if (!p || !res.ok || !(res.headers.get('content-type') || '').includes('text/html')) return res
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
