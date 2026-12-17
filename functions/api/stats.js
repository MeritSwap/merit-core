// GET /api/stats?key=ADMIN_KEY          → volume report (HTML; JSON with &format=json)
// GET /api/stats?public=1               → total volume + swap count only (in case it's shown on the site)
// Only swaps verified as "completed" by their source (NEAR / Relay / Midgard) are counted.
import { requireAdmin } from '../_shared/admin.js'
export async function onRequestGet({ request, env }) {
  const url = new URL(request.url)
  if (!env.ERRLOG) return new Response('Not found', { status: 404 })
  if (url.searchParams.get('public') === '1') {
    const t = (await env.ERRLOG.get('stats:total', 'json', { cacheTtl: 300 })) || { count: 0, usd: 0 }
    return new Response(JSON.stringify({ swaps: t.count, volumeUsd: Math.round(t.usd) }), { headers: { 'content-type': 'application/json', 'cache-control': 'public, max-age=300' } })
  }
  const denied = await requireAdmin(request, env)
  if (denied) return denied
  const total = (await env.ERRLOG.get('stats:total', 'json')) || { count: 0, usd: 0, src: {}, pairs: {} }
  const days = []
  for (let i = 0; i < 30; i++) {
    const d = new Date(Date.now() - i * 86400e3).toISOString().slice(0, 10)
    days.push([d, env.ERRLOG.get(`stats:d:${d}`, 'json')])
  }
  const daily = (await Promise.all(days.map(async ([d, p]) => [d, await p]))).filter(([, v]) => v)
  if (url.searchParams.get('format') === 'json') return new Response(JSON.stringify({ total, daily: Object.fromEntries(daily) }), { headers: { 'content-type': 'application/json', 'cache-control': 'no-store' } })
  const $ = (n) => '$' + Number(n || 0).toLocaleString('en-US', { maximumFractionDigits: 0 })
  const esc = (s) => String(s).replace(/[&<>"]/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' }[c]))
  const rows = (o) => Object.entries(o || {}).sort((a, b) => (b[1].usd ?? b[1]) - (a[1].usd ?? a[1]))
  const html = `<!doctype html><meta charset="utf-8"><meta name="robots" content="noindex"><title>MeritSwap stats</title>
<style>body{font:14px system-ui;margin:32px;color:#222;max-width:820px}h1{font-size:22px}.big{font-size:32px;font-weight:700}table{border-collapse:collapse;width:100%;margin:10px 0 26px}td,th{padding:6px 10px;border-bottom:1px solid #eee;text-align:left}th{color:#888;font-weight:500}.r{text-align:right}</style>
<h1>MeritSwap volume</h1><p><a href="/api/swaps?key=${esc(url.searchParams.get('key'))}">Recent swaps →</a></p><p class="big">${$(total.usd)} <small style="font-size:15px;color:#888">· ${total.count} swaps (verified)</small></p>
<h3>By route</h3><table><tr><th>Route</th><th class="r">Swaps</th><th class="r">Volume</th></tr>${rows(total.src).map(([k, v]) => `<tr><td>${esc(k)}</td><td class="r">${v.count}</td><td class="r">${$(v.usd)}</td></tr>`).join('')}</table>
<h3>Top pairs</h3><table><tr><th>Pair</th><th class="r">Swaps</th></tr>${rows(total.pairs).slice(0, 15).map(([k, v]) => `<tr><td>${esc(k.replace('>', ' → '))}</td><td class="r">${v}</td></tr>`).join('')}</table>
<h3>Last 30 days</h3><table><tr><th>Day</th><th class="r">Swaps</th><th class="r">Volume</th></tr>${daily.map(([d, v]) => `<tr><td>${d}</td><td class="r">${v.count}</td><td class="r">${$(v.usd)}</td></tr>`).join('')}</table>`
  return new Response(html, { headers: { 'content-type': 'text/html; charset=utf-8', 'cache-control': 'no-store' } })
}
