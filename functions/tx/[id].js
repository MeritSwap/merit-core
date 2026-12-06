// /tx/<short id>: swap tracking screen. Each tracking link is personal so there's no prebuilt page; the /tx screen is served
// (since 404.html was added, Cloudflare Pages no longer serves the home page for unknown paths). Closed to search engines.
export async function onRequestGet({ request, env }) {
  const res = await env.ASSETS.fetch(new Request(new URL('/tx', request.url), request))
  const h = new Headers(res.headers)
  h.set('X-Robots-Tag', 'noindex')
  return new Response(res.body, { status: res.ok ? 200 : res.status, headers: h })
}
