// Cloudflare Pages Function: GET /api/errors?key=ADMIN_KEY
// Shows the route errors of the last 14 days, most frequent first.
// Requires ADMIN_KEY (Settings → Variables and Secrets) and ERRLOG (KV binding).
import { requireAdmin } from '../_shared/admin.js'

const esc = (s) => String(s).replace(/[&<>"]/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' }[c]))

export async function onRequestGet({ request, env }) {
  const url = new URL(request.url)
  const denied = await requireAdmin(request, env)
  if (denied) return denied
  if (!env.ERRLOG) return new Response('ERRLOG KV namespace is not bound to this project.', { status: 500 })

  const rows = []
  let cursor
  do {
    const page = await env.ERRLOG.list({ prefix: 'e:', cursor })
    const vals = await Promise.all(page.keys.map((k) => env.ERRLOG.get(k.name, 'json')))
    vals.forEach((v) => v && rows.push(v))
    cursor = page.list_complete ? null : page.cursor
  } while (cursor && rows.length < 2000)

  // Same source + error: days are summed
  const agg = new Map()
  for (const r of rows) {
    const k = r.source + '|' + r.msg
    const a = agg.get(k) || { source: r.source, msg: r.msg, pair: r.pair, count: 0, last: 0, days: {} }
    a.count += r.count
    a.last = Math.max(a.last, r.last)
    a.days[r.day] = (a.days[r.day] || 0) + r.count
    agg.set(k, a)
  }
  const list = [...agg.values()].sort((a, b) => b.count - a.count)

  if (url.searchParams.get('format') === 'json') return Response.json(list)

  const bySource = {}
  list.forEach((a) => { bySource[a.source] = (bySource[a.source] || 0) + a.count })
  const html = `<!doctype html><meta charset="utf-8"><meta name="robots" content="noindex"><title>MeritSwap route errors</title>
<style>body{font:14px system-ui;margin:32px;color:#1d1a14;background:#f3ead2}table{border-collapse:collapse;width:100%;background:#fff;border-radius:12px;overflow:hidden}td,th{padding:8px 12px;border-bottom:1px solid #eee;text-align:left;vertical-align:top}th{background:#1d1a14;color:#fff;font-weight:600}.n{text-align:right;font-variant-numeric:tabular-nums}.pill{display:inline-block;margin:0 8px 8px 0;padding:6px 12px;border-radius:99px;background:#1d1a14;color:#fff}</style>
<h1>Route errors · last 14 days</h1>
<p>${Object.entries(bySource).sort((a, b) => b[1] - a[1]).map(([s, n]) => `<span class="pill">${esc(s)}: ${n}</span>`).join('') || 'No errors recorded.'}</p>
<table><tr><th>Source</th><th>Error</th><th>Example pair</th><th class="n">Count</th><th>Last seen (UTC)</th></tr>
${list.map((a) => `<tr><td>${esc(a.source)}</td><td>${esc(a.msg)}</td><td>${esc(a.pair || '')}</td><td class="n">${a.count}</td><td>${new Date(a.last).toISOString().slice(0, 16).replace('T', ' ')}</td></tr>`).join('')}
</table>`
  return new Response(html, { headers: { 'content-type': 'text/html; charset=utf-8', 'cache-control': 'no-store' } })
}
