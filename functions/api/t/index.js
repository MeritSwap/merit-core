// POST /api/t  { track }  →  { id }   Creates a short tracking link: meritswap.com/tx/<id>
import { parseTrack, idFor, jres, limited, TTL, swapMeta, sweepPending } from '../../_shared/short.js'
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
  if (!o) return jres(400, { message: 'Invalid swap data' })
  // If an old (16-character) record exists for this swap, use it: the same swap must not be recorded twice
  const old = await idFor(o, 16)
  const oldRec = await env.ERRLOG.get(`t:${old}`, 'json')
  waitUntil?.(sweepPending(env).catch(() => {}))
  if (oldRec) return jres(200, { id: old, ...(oldRec.proof ? { proof: oldRec.proof } : {}) })
  const id = await idFor(o)
  const key = `t:${id}`
  // If the same swap is recorded again, nothing is written (protects the KV write quota)
  const existing = await env.ERRLOG.get(key, 'json')
  if (existing) return jres(200, { id, ...(existing.proof ? { proof: existing.proof } : {}) })
  const created = Date.now()
  const r = await receiptFor(env, body, o)
  await env.ERRLOG.put(key, JSON.stringify({ track: body.track, created, ...(r ? { proof: r.id } : {}) }), { expirationTtl: TTL, metadata: swapMeta(o, { created }) })
  waitUntil?.(maybeClose(env))
  return jres(200, { id, ...(r ? { proof: r.id } : {}) })
}
