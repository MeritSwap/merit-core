// GET  /api/t/<id>  → { track }          Fetches swap info from a short link
// POST /api/t/<id>  → { counted }        Called when a swap finishes: added to volume once if verified with the source
import { ID_RE, parseTrack, jres, limited, verifyDone, markDone, sweepPending } from '../../_shared/short.js'

export async function onRequestGet({ params, env, waitUntil }) {
  waitUntil?.(sweepPending(env).catch(() => {}))
  if (!env.ERRLOG || !ID_RE.test(params.id)) return jres(404, { message: 'Not found' })
  const rec = await env.ERRLOG.get(`t:${params.id}`, 'json')
  if (!rec) return jres(404, { message: 'Not found' })
  // If the server verified this swap as "completed" with its source (markDone), whoever opens the link sees it too:
  // even if the source's API is blocked in the user's region (e.g. BOB Gateway returns 451 in some countries)
  const done = rec.done && !rec.dup ? { done: rec.done, ...(rec.usd > 0 ? { usd: Math.round(rec.usd * 100) / 100 } : {}), ...(rec.tx ? { tx: rec.tx } : {}) } : {}
  return jres(200, { track: rec.track, ...(rec.proof ? { proof: rec.proof } : {}), ...done })
}

export async function onRequestPost({ request, params, env }) {
  if (!env.ERRLOG || !ID_RE.test(params.id)) return jres(404, { message: 'Not found' })
  if (limited(request, 20)) return jres(429, { message: 'Too many requests.' })
  const key = `t:${params.id}`
  const rec = await env.ERRLOG.get(key, 'json')
  if (!rec) return jres(404, { message: 'Not found' })
  if (rec.void) return jres(200, { counted: false })
  if (rec.done) return jres(200, { counted: !rec.dup })
  const o = parseTrack(rec.track)
  if (!o) return jres(404, { message: 'Not found' })
  const v = await verifyDone(o, env, rec.created).catch(() => null)
  if (!v?.ok) return jres(200, { counted: false })
  // If the source gives no USD, the value at opening time from the tracking data is used; absurd values are capped
  // Only the USD value the route itself reports is counted; the value in the tracking data comes from the
  // browser and is never trusted for the public totals.
  let usd = v.usd > 0 ? v.usd : 0
  usd = Math.min(Math.max(usd, 0), 5_000_000)
  const counted = await markDone(env.ERRLOG, key, rec, o, usd, v.ref, v.tx, v.at, true, v.rf != null ? { rf: v.rf } : {})
  return jres(200, { counted })
}
