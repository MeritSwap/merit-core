// GET /api/v1/swaps/<swap_id> — where a swap is: awaiting_deposit, processing, completed, refunding, refunded or expired.
import { swapStatus, ROUTE_NAMES } from '../../../../src/lib/engine.js'
import { parseTrack } from '../../../_shared/short.js'
import { decodeTrack } from '../../../../src/lib/track.js'
import { setup, ok, fail, asResponse, overLimit, limitedResponse, preflight, SITE } from '../../../_shared/apiv1.js'

export const onRequestOptions = preflight
const ID_RE = /^[0-9A-Za-z]{16}(?:[0-9A-Za-z]{8})?$/

export async function onRequestGet({ request, env, params, waitUntil }) {
  if (overLimit(request, 'status', 60)) return limitedResponse()
  const id = String(params.id || '')
  if (!ID_RE.test(id)) return fail(400, 'invalid_swap_id', 'swap_id must be the id returned by POST /api/v1/swaps.')
  if (!env.ERRLOG) return fail(503, 'not_configured', 'Swap tracking isn\'t available right now.')
  try {
    setup(env, request, waitUntil)
    const rec = await env.ERRLOG.get(`t:${id}`, 'json')
    const raw = rec?.track && parseTrack(rec.track)
    const o = raw && decodeTrack(rec.track)
    if (!o) return fail(404, 'not_found', 'No swap with this id. Swaps are kept for 90 days.')
    if (o.wallet || o.kind === 'limit') return fail(404, 'not_found', 'This swap can only be tracked on its page: ' + `${SITE}/tx/${id}`)
    const st = await swapStatus(o)
    return ok({
      swap_id: id,
      route: o.source,
      route_name: ROUTE_NAMES[o.source] || o.source,
      from: o.from?.id || null,
      to: o.to?.id || null,
      amount_in: String(o.amount),
      destination: o.dest,
      ...st,
      track_url: `${SITE}/tx/${id}`,
    })
  } catch (e) { return asResponse(e) }
}
