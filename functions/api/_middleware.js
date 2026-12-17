// Security headers for every /api/* answer. Cloudflare applies public/_headers to static files only, so answers made
// by functions (the route proxy, the public API, the admin pages) would otherwise go out without them. Nothing here
// runs code or loads anything: JSON needs no permissions, and the admin pages need only their inline styles.
// Scoped to /api/* on purpose: a site-wide middleware would run on every static file and count against the quota.
const CSP = "default-src 'none'; style-src 'unsafe-inline'; frame-ancestors 'none'; base-uri 'none'; form-action 'none'"

export async function onRequest({ next }) {
  const res = await next()
  const h = new Headers(res.headers)
  h.set('x-content-type-options', 'nosniff')
  if (!h.has('content-security-policy')) h.set('content-security-policy', CSP)
  if (!h.has('x-frame-options')) h.set('x-frame-options', 'DENY')
  if (!h.has('referrer-policy')) h.set('referrer-policy', 'no-referrer')
  return new Response(res.body, { status: res.status, statusText: res.statusText, headers: h })
}
