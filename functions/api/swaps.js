// GET /api/swaps?key=ADMIN_KEY   → list of recent swaps (admin only; 404 without the key)
//   &route=near|thorchain|relay|maya|chainflip|houdini|bob   that router only
//   &status=done|open                                    completed only / not completed only
//   &format=json                                         JSON
// Every swap started on the site (with a tracking link) is listed; ones abandoned without a deposit show as "open / expired".
import { parseTrack, swapMeta, verifyDone, markDone, deliveredAt } from '../_shared/short.js'
import { requireAdmin } from '../_shared/admin.js'

const MAX_PAGES = 10          // at most 10,000 records are scanned
const MAX_OLD_READS = 40      // at most this many one-by-one reads for old (summary-less) records (daily KV quota)
// The page no longer refreshes itself and the result is cached for 2 min: a forgotten open tab must not burn the KV quota

export async function onRequestGet(ctx) {
  const { request, env } = ctx
  const url = new URL(request.url)
  const denied = await requireAdmin(request, env)
  if (denied) return denied
  if (!env.ERRLOG) return new Response('Not found', { status: 404 })
  // ?fresh=1 skips the cache
  const tag = [...new Uint8Array(await crypto.subtle.digest('SHA-256', new TextEncoder().encode(env.ADMIN_KEY)))].slice(0, 12).map((b) => b.toString(16).padStart(2, '0')).join('')
  const ck = new Request(url.origin + '/__cache/swaps-' + tag + '?' + [...url.searchParams].filter(([k]) => k !== 'key' && k !== 'fresh').map((p) => p.join('=')).sort().join('&'))
  if (!url.searchParams.get('fresh')) { const hit = await caches.default.match(ck); if (hit) return hit }
  const res = await build(request, env, url)
  if (res.ok) ctx.waitUntil(caches.default.put(ck, new Response(res.clone().body, { headers: { ...Object.fromEntries(res.headers), 'cache-control': 'public, max-age=120' } })))
  return res
}

async function build(request, env, url) {

  // 1) List all tracking records with their summaries
  const keys = []
  let cursor
  for (let i = 0; i < MAX_PAGES; i++) {
    const r = await env.ERRLOG.list({ prefix: 't:', cursor })
    keys.push(...r.keys)
    if (r.list_complete) break
    cursor = r.cursor
  }

  // 2) Read and decode old records without a summary
  let reads = 0
  const rows = await Promise.all(keys.map(async (k) => {
    let m = k.metadata
    if (!m && reads++ < MAX_OLD_READS) {
      const rec = await env.ERRLOG.get(k.name, 'json').catch(() => null)
      const o = rec && parseTrack(rec.track)
      if (o) m = swapMeta(o, { created: rec.created, done: rec.done, usd: rec.usd })
    }
    return m ? { id: k.name.slice(2), ...m } : null
  }))

  // 3) Check recent swaps not yet reported as completed with their source (the user may have closed the page).
  //    Expired ones are checked too: the user may have sent before expiry. At most 12, so the page stays fast.
  const now = Date.now()
  const pending = rows.filter((r) => r && !r.done && now - (r.created || 0) < 3 * 86400e3)
    .sort((a, b) => (b.created || 0) - (a.created || 0)).slice(0, 12)
  await Promise.all(pending.map(async (r) => {
    try {
      const key = `t:${r.id}`
      const rec = await env.ERRLOG.get(key, 'json')
      const o = rec && !rec.done && parseTrack(rec.track)
      if (!o) return
      const v = await verifyDone(o, env, rec.created)
      if (!v?.ok) return
      const usd = Math.min(Math.max(v.usd > 0 ? v.usd : Number(o.u) || 0, 0), 5_000_000)
      const counted = await markDone(env.ERRLOG, key, rec, o, usd, v.ref, v.tx, v.at, false)
      const del = deliveredAt(rec.created, v.at, false)
      Object.assign(r, { done: Date.now(), usd, ...(del ? { at: del.t } : {}), ...(counted ? {} : { dup: 1 }) })
    } catch { /* if it can't be checked, the old status stays */ }
  }))

  const route = url.searchParams.get('route'), status = url.searchParams.get('status')
  const list = rows.filter(Boolean)
    .map((r) => ({ ...r, state: r.dup ? 'dup' : r.done ? 'done' : r.w ? 'sent' : r.e && r.e < now ? 'expired' : 'open' }))
    .filter((r) => r.state !== 'dup') // duplicate records of the same real swap are not shown
    .filter((r) => (!route || r.s === route) && (!status || (status === 'done' ? r.state === 'done' : r.state !== 'done')))
    .sort((a, b) => (b.created || 0) - (a.created || 0))
    .slice(0, 300)

  if (url.searchParams.get('format') === 'json') return new Response(JSON.stringify({ count: list.length, swaps: list }), { headers: { 'content-type': 'application/json', 'cache-control': 'no-store' } })

  const esc = (s) => String(s ?? '').replace(/[&<>"]/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' }[c]))
  const $ = (n) => (n > 0 ? '$' + Number(n).toLocaleString('en-US', { maximumFractionDigits: n < 100 ? 2 : 0 }) : '—')
  const num = (v) => { const n = Number(v); return Number.isFinite(n) ? n.toLocaleString('en-US', { maximumFractionDigits: n < 1 ? 6 : 4 }) : esc(v) }
  const ago = (t) => { if (!t) return '—'; const s = Math.max(0, (now - t) / 1000); return s < 60 ? 'just now' : s < 3600 ? `${Math.floor(s / 60)} min ago` : s < 86400 ? `${Math.floor(s / 3600)} h ${Math.floor((s % 3600) / 60)} min ago` : `${Math.floor(s / 86400)} d ago` }
  const took = (ms) => { const m = Math.max(0, Math.round(ms / 60000)); return m < 1 ? '<1 min' : m < 90 ? `${m} min` : `${(m / 60).toFixed(1)} h` }
  const short = (a) => (a && a.length > 16 ? `${a.slice(0, 8)}…${a.slice(-6)}` : a || '')
  const NAMES = { thorchain: 'THORChain', near: 'NEAR Intents', relay: 'Relay', maya: 'Maya', chainflip: 'Chainflip', houdini: 'Houdini (Private)', bob: 'BOB Gateway', layerswap: 'Layerswap' }
  const STATE = { done: ['Completed', 'ok'], open: ['Waiting / not paid', 'wait'], expired: ['Expired, not paid', 'off'], sent: ['Sent from wallet', 'wait'], dup: ['Duplicate, not counted', 'off'] }
  const day = list.filter((r) => now - (r.created || 0) < 86400e3)
  const dayDone = day.filter((r) => r.state === 'done')
  const q = (o) => { const p = new URLSearchParams({ key: url.searchParams.get('key') }); for (const [k, v] of Object.entries({ route, status, ...o })) if (v) p.set(k, v); return '?' + p }
  const chip = (label, o, on) => `<a class="chip${on ? ' on' : ''}" href="${esc(q(o))}">${label}</a>`

  const html = `<!doctype html><meta charset="utf-8"><meta name="robots" content="noindex"><meta name="referrer" content="no-referrer"><meta name="viewport" content="width=device-width,initial-scale=1"><title>Merit · Recent swaps</title>
<style>body{font:14px system-ui;margin:28px;color:#222;background:#fafafa}h1{font-size:22px;margin:0 0 4px}.sub{color:#888;margin-bottom:18px}.cards{display:flex;gap:12px;flex-wrap:wrap;margin-bottom:16px}.card{background:#fff;border:1px solid #eee;border-radius:10px;padding:10px 16px}.card b{display:block;font-size:22px}.chips{margin:6px 0}.chip{display:inline-block;padding:4px 10px;margin:0 6px 6px 0;border:1px solid #ddd;border-radius:20px;color:#333;text-decoration:none;background:#fff}.chip.on{background:#222;color:#fff;border-color:#222}.wrap{overflow-x:auto;background:#fff;border:1px solid #eee;border-radius:10px}table{border-collapse:collapse;width:100%;white-space:nowrap}td,th{padding:8px 12px;border-bottom:1px solid #f0f0f0;text-align:left}th{color:#888;font-weight:500;position:sticky;top:0;background:#fff}.r{text-align:right}.muted{color:#999;font-size:12px}.st{padding:2px 8px;border-radius:10px;font-size:12px}.ok{background:#e3f7e8;color:#17803a}.wait{background:#fff4dc;color:#a56a00}.off{background:#f1f1f1;color:#888}a{color:#d4621a}</style>
<h1>Recent swaps</h1><div class="sub">Only you can open this page. Refreshes every minute · newest first · ${list.length} shown</div>
<div class="cards"><div class="card">Started (24 h)<b>${day.length}</b></div><div class="card">Completed (24 h)<b>${dayDone.length}</b></div><div class="card">Volume (24 h, completed)<b>${$(dayDone.reduce((a, r) => a + (Number(r.usd) || Number(r.u) || 0), 0))}</b></div><div class="card"><a href="/api/stats${esc(q({ route: '', status: '' }).replace(/&.*/, ''))}">All-time stats →</a></div></div>
<div class="chips">${chip('All routes', { route: '' }, !route)}${Object.entries(NAMES).map(([k, v]) => chip(v, { route: k }, route === k)).join('')}</div>
<div class="chips">${chip('Any status', { status: '' }, !status)}${chip('Completed', { status: 'done' }, status === 'done')}${chip('Not completed', { status: 'open' }, status === 'open')}</div>
<div class="wrap"><table><tr><th>When</th><th>Route</th><th>From</th><th></th><th>To</th><th class="r">Value</th><th>Status</th><th>Receiver</th><th>Track</th></tr>
${list.map((r) => `<tr><td>${ago(r.created)}<div class="muted">${r.created ? new Date(r.created).toISOString().slice(0, 16).replace('T', ' ') + ' UTC' : ''}</div></td>
<td>${esc(NAMES[r.s] || r.s)}${r.k === 'limit' ? ' <span class="muted">limit</span>' : ''}${r.w ? ' <span class="muted">wallet</span>' : ''}</td>
<td><b>${num(r.n)}</b> ${esc(r.f)} <span class="muted">${esc(r.fc)}</span></td><td>→</td>
<td>${r.o ? `<b>${num(r.o)}</b> ` : ''}${esc(r.t)} <span class="muted">${esc(r.tc)}</span></td>
<td class="r">${$(Number(r.usd) || Number(r.u))}</td>
<td><span class="st ${STATE[r.state][1]}">${STATE[r.state][0]}</span>${r.done ? `<div class="muted">${r.at && r.created ? `took ${took(r.at - r.created)}` : `seen ${ago(r.done)}`}</div>` : ''}</td>
<td class="muted" title="${esc(r.d)}">${esc(short(r.d))}</td>
<td><a href="/tx/${esc(r.id)}" target="_blank" rel="noreferrer">open</a></td></tr>`).join('')}
${list.length ? '' : '<tr><td colspan="9" class="muted">No swaps yet.</td></tr>'}</table></div>
<p class="muted">“Completed” = payout confirmed by the route itself. “Waiting / not paid” = the deposit address was shown but completion isn't confirmed yet (the user may not have sent, or the tracking page was closed before the payout).</p>`
  return new Response(html, { headers: { 'content-type': 'text/html; charset=utf-8', 'cache-control': 'no-store', 'x-robots-tag': 'noindex' } })
}
