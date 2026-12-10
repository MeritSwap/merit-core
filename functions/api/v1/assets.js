// GET /api/v1/assets — every asset the API can swap, with the routes that can send or receive it.
import { listAssets } from '../../../src/lib/engine.js'
import { setup, ok, asResponse, overLimit, limitedResponse, preflight } from '../../_shared/apiv1.js'

export const onRequestOptions = preflight

export async function onRequestGet({ request, env, waitUntil }) {
  if (overLimit(request, 'assets', 30)) return limitedResponse()
  const key = new Request('https://meritswap.com/api/v1/assets?v=1')
  try {
    const hit = await caches.default.match(key)
    if (hit) return hit
  } catch { /* no cache: build it */ }
  try {
    setup(env, request, waitUntil)
    const res = ok({ assets: await listAssets() }, 200, { 'cache-control': 'public, max-age=600' })
    waitUntil?.(caches.default.put(key, res.clone()).catch(() => {}))
    return res
  } catch (e) { return asResponse(e) }
}
