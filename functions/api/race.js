// "Route race": when users ask for a price, which route gave the best one? No personal data: only the route name and the day.
// POST /api/race {best:"near", n:4}  → counted (at most 20 per IP per minute; summed in memory per server and written to KV at most every 10 min)
// GET  /api/race                     → totals of the last 7 days (cached)
const SOURCES = new Set(['thorchain', 'maya', 'near', 'chainflip', 'relay', 'bob', 'layerswap', 'rift'])
const buf = new Map() // day → {source: count}
let lastFlush = 0
const hits = new Map()
const day = (t = Date.now()) => new Date(t).toISOString().slice(0, 10)

async function flush(kv) {
  if (!buf.size) return
  const items = [...buf.entries()]; buf.clear(); lastFlush = Date.now()
  for (const [d, add] of items) {
    const cur = (await kv.get(`race:d:${d}`, 'json')) || {}
    for (const [k, v] of Object.entries(add)) cur[k] = (cur[k] || 0) + v
    await kv.put(`race:d:${d}`, JSON.stringify(cur), { expirationTtl: 120 * 86400 })
  }
}

export async function onRequestPost({ request, env, waitUntil }) {
  if (!env.ERRLOG) return new Response(null, { status: 204 })
  const ip = request.headers.get('cf-connecting-ip') || 'x', now = Date.now()
  let h = hits.get(ip); if (!h || now - h.t > 60_000) { h = { t: now, n: 0 }; hits.set(ip, h) }
  if (++h.n > 20) return new Response(null, { status: 204 })
  if (hits.size > 5000) for (const [k, v] of hits) if (now - v.t > 60_000) hits.delete(k)
  let b = {}
  try { b = await request.json() } catch { return new Response(null, { status: 204 }) }
  if (!SOURCES.has(b.best) || !(Number(b.n) >= 2)) return new Response(null, { status: 204 })
  const d = day(), m = buf.get(d) || {}
  m[b.best] = (m[b.best] || 0) + 1; buf.set(d, m)
  if (now - lastFlush > 10 * 60_000) waitUntil(flush(env.ERRLOG))
  return new Response(null, { status: 204 })
}

export async function onRequestGet({ request, env, waitUntil }) {
  if (!env.ERRLOG) return new Response('{}', { headers: { 'content-type': 'application/json' } })
  const key = new Request(new URL('/api/race?v=1', request.url).toString())
  const hit = await caches.default.match(key)
  if (hit) return hit
  const days = await Promise.all([...Array(7)].map((_, i) => env.ERRLOG.get(`race:d:${day(Date.now() - i * 86400e3)}`, 'json')))
  const total = {}
  for (const d of days) for (const [k, v] of Object.entries(d || {})) total[k] = (total[k] || 0) + v
  const res = new Response(JSON.stringify({ days: 7, wins: total }), { headers: { 'content-type': 'application/json', 'cache-control': 'public, max-age=600' } })
  waitUntil(caches.default.put(key, res.clone()))
  return res
}
