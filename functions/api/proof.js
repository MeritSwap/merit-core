// GET /api/proof?id=r…        → { raw, leaf, day, anchor: { root, index, n, path, ots } | null }
// GET /api/proof?day=YYYY-MM-DD → the day's text file (root + all leaves)  (text/plain, downloadable)
// GET /api/proof?ots=YYYY-MM-DD → the OpenTimestamps proof (.ots) of the same file
// Receipts are written via /api/t when a swap is opened (functions/_shared/proof.js).
import { jres, limited } from '../_shared/short.js'
import { merkle, pathFor, closeDay, maybeClose, otsFile } from '../_shared/proof.js'

const DAY = /^\d{4}-\d{2}-\d{2}$/
const today = () => new Date().toISOString().slice(0, 10)
// A day is closed only 15 min after it ends: because the KV list updates late, receipts written close to midnight
// must not be left out of the close (a closed day never changes again)
const closable = (day) => Date.now() >= Date.parse(day + 'T00:00:00Z') + 86400_000 + 15 * 60_000

export async function onRequestGet({ request, env, waitUntil }) {
  if (!env.ERRLOG) return jres(503, { message: 'Receipts are not configured.' })
  if (limited(request, 60)) return jres(429, { message: 'Too many requests.' })
  const q = new URL(request.url).searchParams
  waitUntil?.(maybeClose(env))
  const id = q.get('id'), day = q.get('day') || q.get('ots')
  if (id) {
    if (!/^r[0-9a-f]{24}$/.test(id)) return jres(404, { message: 'Receipt not found.' })
    const r = await env.ERRLOG.get(`proof:r:${id}`, 'json')
    if (!r) return jres(404, { message: 'Receipt not found.' })
    let anchor = null
    if (r.day < today()) {
      const rec = await env.ERRLOG.get(`proof:day:${r.day}`, 'json') || (closable(r.day) ? await closeDay(env, r.day).catch(() => null) : null)
      const index = rec ? rec.ids.indexOf(id) : -1
      if (rec && index >= 0) {
        const leaves = rec.text.split('\n').filter((l) => /^r[0-9a-f]{24} [0-9a-f]{64}$/.test(l)).map((l) => l.split(' ')[1])
        const { layers } = await merkle(leaves)
        anchor = { root: rec.root, index, n: rec.n, path: pathFor(layers, index), ots: rec.ots.length }
      }
    }
    return jres(200, { raw: r.raw, leaf: r.leaf, day: r.day, anchor }, anchor ? { 'cache-control': 'public, max-age=3600' } : {})
  }
  if (day && DAY.test(day)) {
    if (day >= today()) return jres(404, { message: 'This day is still open. Receipts are anchored after it ends (UTC).' })
    const rec = await env.ERRLOG.get(`proof:day:${day}`, 'json') || (closable(day) ? await closeDay(env, day).catch(() => null) : null)
    if (!rec) return jres(404, { message: closable(day) ? 'No anchored receipts for this day.' : 'This day is being anchored. Please check again in a few minutes.' })
    const name = `merit-receipts-${day}`
    if (q.get('ots')) return new Response(await otsFile(rec), { headers: { 'content-type': 'application/octet-stream', 'content-disposition': `attachment; filename="${name}.txt.ots"`, 'cache-control': 'public, max-age=86400' } })
    return new Response(rec.text, { headers: { 'content-type': 'text/plain; charset=utf-8', 'content-disposition': `attachment; filename="${name}.txt"`, 'cache-control': 'public, max-age=86400' } })
  }
  return jres(400, { message: 'Pass ?id=, ?day= or ?ots=' })
}
