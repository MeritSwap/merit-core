// POST /api/seal  { r: route, a: deposit address, d: recipient, f: refund address, z: seal }  →  { ok }
// Checks a tracking link's seal (see sealOf in _shared/short.js): true only if Merit's server sealed exactly this
// deposit address to exactly this recipient (and refund address) when the route opened it. Nothing is stored.
import { sealOk, SEAL_ROUTES, jres, limited } from '../_shared/short.js'

export async function onRequestPost({ request, env }) {
  if (limited(request, 60)) return jres(429, { message: 'Too many requests.' })
  const text = await request.text().catch(() => '')
  if (text.length > 2000) return jres(413, { message: 'Too large' })
  let b
  try { b = JSON.parse(text) } catch { return jres(400, { message: 'Bad request' }) }
  const str = (v, n) => (typeof v === 'string' && v.length <= n ? v : null)
  const r = str(b?.r, 20), a = str(b?.a, 200), d = str(b?.d, 200), f = str(b?.f ?? '', 200), z = str(b?.z, 64)
  if (!r || !SEAL_ROUTES.includes(r) || !a || !d || f == null || !z) return jres(400, { message: 'Bad request' })
  return jres(200, { ok: await sealOk(env, r, a, d, f, z) })
}

export const onRequestGet = () => jres(405, { message: 'Method not allowed' })
