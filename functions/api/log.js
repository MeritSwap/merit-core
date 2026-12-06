// Cloudflare Pages Function: POST /api/log
// The browser sends a short record here when a swap source (NEAR, Relay, THORChain…) returns an error.
// No personal data is kept: only the source, a simplified error text and the coin pair.
// If a KV named ERRLOG is bound, daily counters are kept there (14 days); otherwise they are only
// written to Cloudflare's "Real-time logs" screen.

const clean = (s, n) => String(s || '').slice(0, n)
// Strip addresses, numbers and long ids so the same error collapses into one line
const normalize = (m) => clean(m, 300)
  .replace(/0x[0-9a-f]{6,}/gi, 'hex…')
  .replace(/\b[13bc][a-z0-9]{25,}\b/gi, 'addr…')
  .replace(/\b[0-9a-f]{24,}\b/gi, 'id…')
  .replace(/\d+(\.\d+)?/g, 'N')
  .trim()

async function hash(s) {
  const h = await crypto.subtle.digest('SHA-256', new TextEncoder().encode(s))
  return [...new Uint8Array(h)].slice(0, 6).map((b) => b.toString(16).padStart(2, '0')).join('')
}

// At most 20 reports per IP per minute: the KV write quota can't be exhausted through abuse
const hits = new Map()
function limited(ip) {
  const now = Date.now()
  let h = hits.get(ip)
  if (!h || now - h.t > 60_000) { h = { t: now, n: 0 }; hits.set(ip, h) }
  h.n++
  if (hits.size > 5000) for (const [k, v] of hits) if (now - v.t > 60_000) hits.delete(k)
  return h.n > 20
}

const buf = new Map()
const wr = { day: '', n: 0 }
const writes = (day) => { if (wr.day !== day) { wr.day = day; wr.n = 0; buf.clear() } return wr.n }

export async function onRequestPost({ request, env }) {
  const ok = new Response(null, { status: 204 })
  if (limited(request.headers.get('cf-connecting-ip') || 'unknown')) return ok
  const text = await request.text()
  if (text.length > 4000) return ok
  let items
  try { items = [].concat(JSON.parse(text)).slice(0, 10) } catch { return ok }
  // Browser security policy (CSP) violation report: which rule blocked what
  items = items.map((it) => {
    const r = it?.['csp-report']
    if (!r) return it
    let blocked = String(r['blocked-uri'] || '')
    // Violations triggered by browser extensions are noise: never recorded
    if (/^(chrome|moz|safari|ms-browser)(-web)?-extension:|^(about|data|blob):/i.test(blocked) || /extension/i.test(String(r['source-file'] || ''))) return null
    try { blocked = new URL(blocked).origin } catch { /* inline, eval etc. */ }
    let page = ''
    try { page = new URL(r['document-uri']).pathname } catch { /* none */ }
    return { source: 'csp', error: `${r['effective-directive'] || r['violated-directive'] || '?'} blocked ${blocked || 'inline'}`, pair: page }
  })
  const day = new Date().toISOString().slice(0, 10)
  for (const it of items) {
    if (!it) continue
    const source = clean(it?.source, 20).replace(/[^a-z0-9]/gi, '')
    const msg = normalize(it?.error)
    if (!source || !msg) continue
    const pair = clean(it?.pair, 40)
    console.log(JSON.stringify({ t: 'route-error', source, msg, pair }))
    if (!env.ERRLOG) continue
    const key = `e:${day}:${source}:${await hash(msg)}`
    // Don't exhaust the KV write quota (1,000 per day): the same error is written at most once per 30 minutes on this
    // server instance; repeats in between are counted in memory and added to the next write. At most 60 writes per instance per day.
    const now = Date.now(), b = buf.get(key) || { n: 0, t: 0 }
    b.n++; buf.set(key, b)
    if (now - b.t < 30 * 60_000 || writes(day) >= 60) continue
    const n = b.n; b.n = 0; b.t = now
    try {
      const prev = await env.ERRLOG.get(key, 'json')
      await env.ERRLOG.put(key, JSON.stringify({ day, source, msg, pair: pair || prev?.pair || '', count: (prev?.count || 0) + n, last: now }), { expirationTtl: 14 * 86400 })
      wr.n++
    } catch { /* KV write quota etc. */ }
  }
  return ok
}

export const onRequestGet = () => new Response('Method not allowed', { status: 405 })
