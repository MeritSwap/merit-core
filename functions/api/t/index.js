// POST /api/t  { track }  →  { id }   Creates a short tracking link: meritswap.com/tx/<id>
import { handMade, parseTrack, idFor, keyedId, swapKey, jres, limited, recordLimited, TTL, swapMeta, sweepPending } from '../../_shared/short.js'
import { cleanSnap, independentQuotes, createReceipt, maybeClose } from '../../_shared/proof.js'

// Receipt (provable best price): when a swap is first recorded, the routes the browser saw + the server's independent quotes
async function receiptFor(env, body, o) {
  const snap = cleanSnap(body?.snap, o)
  if (!snap) return null
  const indep = await independentQuotes(snap, env).catch(() => ({}))
  return createReceipt(env, snap, indep).catch(() => null)
}

export async function onRequestPost({ request, env, waitUntil }) {
  if (!env.ERRLOG) return jres(503, { message: 'Short links are not configured.' })
  if (limited(request, 30)) return jres(429, { message: 'Too many requests.' })
  let body
  try { body = await request.json() } catch { return jres(400, { message: 'Bad request' }) }
  const o = parseTrack(body?.track)
  if (!o || handMade(swapMeta(o))) return jres(400, { message: 'Invalid swap data' })
  waitUntil?.(sweepPending(env).catch(() => {}))
  const same = (rec) => { const x = rec && parseTrack(rec.track); return !!x && swapKey(x) === swapKey(o) }
  const reply = (id, rec) => jres(200, { id, ...(rec?.proof ? { proof: rec.proof } : {}) })
  // A record is reused only if it holds exactly this swap. Older records were keyed by source + deposit address
  // only, which THORChain wallet-free swaps share: looking those up is limited to swaps that carry their own id.
  if (o.i) {
    for (const old of [await idFor(o, 16), await idFor(o)]) {
      const rec = await env.ERRLOG.get(`t:${old}`, 'json')
      if (same(rec)) return reply(old, rec)
    }
  }
  const id = await keyedId(o, env)
  const key = `t:${id}`
  // If the same swap is recorded again, nothing is written (protects the KV write quota)
  const existing = await env.ERRLOG.get(key, 'json')
  if (existing) return same(existing) ? reply(id, existing) : jres(409, { message: 'Conflict' })
  // Only new records count against the hourly limit: looking up an existing swap stays free
  if (await recordLimited(request)) return jres(429, { message: 'Too many new swaps from this connection. Please try again later.' })
  const created = Date.now()
  const r = await receiptFor(env, body, o)
  await env.ERRLOG.put(key, JSON.stringify({ track: body.track, created, ...(r ? { proof: r.id } : {}) }), { expirationTtl: TTL, metadata: swapMeta(o, { created }) })
  waitUntil?.(maybeClose(env))
  return jres(200, { id, ...(r ? { proof: r.id } : {}) })
}
