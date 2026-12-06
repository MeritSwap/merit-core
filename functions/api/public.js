import { LATE_MS } from '../_shared/short.js'
// Data for the /transactions page: totals of verified swaps (confirmed "completed" by their source), the last 30 days and recent swaps.
// No personal data: no addresses, transaction ids or IPs are returned. Cached for 10 min (to protect the KV read quota).
export async function onRequestGet({ request, env, waitUntil }) {
  const json = (o, max = 600) => new Response(JSON.stringify(o), { headers: { 'content-type': 'application/json', 'cache-control': `public, max-age=${max}` } })
  if (!env.ERRLOG) return json({ total: { count: 0, usd: 0, src: {} }, days: [], recent: [] }, 60)
  const key = new Request(new URL('/api/public?v=3', request.url).toString())
  const hit = await caches.default.match(key)
  if (hit) return hit
  const kv = env.ERRLOG
  const dates = [...Array(30)].map((_, i) => new Date(Date.now() - i * 86400e3).toISOString().slice(0, 10))
  const [total, recent, ...daily] = await Promise.all([kv.get('stats:total', 'json'), kv.get('pub:recent', 'json'), ...dates.map((d) => kv.get(`stats:d:${d}`, 'json'))])
  const t = total || { count: 0, usd: 0, src: {} }
  const res = json({
    total: { count: t.count || 0, usd: Math.round(t.usd || 0), src: Object.fromEntries(Object.entries(t.src || {}).map(([k, v]) => [k, { count: v.count, usd: Math.round(v.usd) }])) },
    days: dates.map((d, i) => ({ d, count: daily[i]?.count || 0, usd: Math.round(daily[i]?.usd || 0) })).reverse(),
    pairs: Object.entries(t.pairs || {}).sort((a, b) => b[1] - a[1]).slice(0, 8).map(([p, n]) => { const [f, to] = p.split('>'); return { f, to, n } }),
    // Long durations not verified with the route's own time (old records: completion noticed late) are not shown
    recent: (recent || []).slice(0, 40).map(({ a, ...x }) => (!a && x.secs > LATE_MS / 1000 ? { ...x, secs: null } : x)),
  })
  waitUntil(caches.default.put(key, res.clone()))
  return res
}
