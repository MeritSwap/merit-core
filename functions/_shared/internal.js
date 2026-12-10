// Server-side use of the site's route modules (src/lib). Those modules call relative /api/<service>/... paths that,
// in the browser, go through Merit's proxy (functions/api/[[path]].js). On the server, fetch() can't take a relative
// URL, so useServerFetch() answers those paths in-process with the same proxy: same allowlists, same keys, same
// caching. Requests made this way are marked so the proxy skips its per-IP limits; the public API applies its own
// limits to the real caller first. Nothing here is specific to one request, so concurrent requests can't mix.
import { onRequest as proxy } from '../api/[[path]].js'
import { markInternal } from './internal-mark.js'

const ORIGIN = 'https://meritswap.com'
let envRef = null
let installed = false

export function useServerFetch(env) {
  envRef = env
  if (installed) return
  installed = true
  const realFetch = globalThis.fetch.bind(globalThis)
  globalThis.fetch = (input, init) => {
    const url = typeof input === 'string' ? input : input instanceof URL ? input.href : input?.url
    // "cache" isn't supported on every Workers compatibility date, and these reads are never cached by the browser anyway
    const opts = init ? Object.fromEntries(Object.entries(init).filter(([k]) => k !== 'cache')) : undefined
    if (typeof url === 'string' && url.startsWith('/api/') && !url.startsWith('/api/v1/')) {
      const request = markInternal(new Request(ORIGIN + url, opts))
      const path = new URL(request.url).pathname.slice('/api/'.length).split('/').filter(Boolean).map((s) => decodeURIComponent(s))
      // An encoded "/" or a dot segment inside a value must never change which upstream path is called
      if (path.some((seg) => /[\/\\]/.test(seg) || seg === '.' || seg === '..')) return Promise.resolve(new Response(JSON.stringify({ message: 'Bad path' }), { status: 400, headers: { 'content-type': 'application/json' } }))
      return proxy({ request, env: envRef, params: { path }, waitUntil: (p) => { if (p && p.catch) p.catch(() => {}) } })
    }
    return realFetch(input, opts)
  }
}
