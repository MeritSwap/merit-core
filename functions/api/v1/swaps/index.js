// POST /api/v1/swaps  { quote_id, destination, refund_address? }
// Opens the swap priced by quote_id and returns the deposit address to send to. The route is asked again with the
// caller's addresses, and every safety check the site runs must pass before an address is returned.
import { findAsset, openSwap, checkSwapInput, depositOf, fromE8, minE8, toE8, feeFromQuote, ROUTE_NAMES, UNLOCKED_RATE, ApiError } from '../../../../src/lib/engine.js'
import { encodeTrack } from '../../../../src/lib/track.js'
import { onRequestPost as recordTrack } from '../../t/index.js'
import { openTag, thorAppMsg } from '../../../_shared/short.js'
import { openLimited, OPEN_MAX } from '../../[[path]].js'
import { setup, ok, fail, asResponse, overLimit, limitedResponse, preflight, pauseFor, readQuote, readJson, callerIp, SITE } from '../../../_shared/apiv1.js'

export const onRequestOptions = preflight

// Stores the swap like the site does, so it gets a tracking page (/tx/<id>) and an id for GET /api/v1/swaps/<id>
async function record(env, request, ch, waitUntil) {
  if (!env.ERRLOG) throw new ApiError(503, 'not_configured', 'Swap tracking isn\'t available right now, so no swap was opened.')
  const req = new Request(`${SITE}/api/t`, {
    method: 'POST',
    headers: { 'content-type': 'application/json', 'cf-connecting-ip': callerIp(request) },
    body: JSON.stringify({ track: encodeTrack(ch) }),
  })
  const r = await recordTrack({ request: req, env, waitUntil })
  const j = await r.json().catch(() => ({}))
  if (!r.ok || !j.id) throw new ApiError(503, 'tracking_failed', 'The swap couldn\'t be recorded, so its address isn\'t shown. Nothing was sent. Please try again.')
  return j.id
}

export async function onRequestPost({ request, env, waitUntil }) {
  if (overLimit(request, 'swaps', 10)) return limitedResponse()
  try {
    setup(env, request, waitUntil)
    const body = await readJson(request)
    const q = await readQuote(env, body.quote_id)
    const [from, to] = await Promise.all([findAsset(q.f, 'from'), findAsset(q.t, 'to')])
    checkSwapInput({ route: q.r, from, to, destination: body.destination, refundAddress: body.refund_address })
    const pause = await pauseFor(request, env)
    if (pause.paused) return fail(503, 'paused', pause.message || 'Swaps are paused right now. Please try again later.')
    // Deposit addresses are limited per connection, shared with the site (the same counter)
    if (await openLimited(request, new URL(request.url))) return fail(429, 'too_many_open_swaps', `Too many open swaps from this connection (${OPEN_MAX} per hour). Complete one or wait, then try again.`)
    // The integrator fee comes only from the signed quote, so it can't be changed or added when opening
    const fee = q.fb ? feeFromQuote(q.r, q.fb, q.fr, to) : null
    const ch = await openSwap({
      route: q.r, from, to, amount: q.a, slippageBps: q.s, expectedE8: BigInt(q.o),
      destination: body.destination, refundAddress: body.refund_address, pause, fee,
    })
    // With the app's own THORName in the memo, the swap no longer names Merit: the tag shows it was opened here
    if (q.r === 'thorchain' && fee) ch.openTag = await openTag(env, 'thorchain', thorAppMsg({ a: ch.address, n: ch.amount, d: ch.dest, m: ch.memo }))
    const id = await record(env, request, ch, waitUntil)
    const expectedE8 = ch.expectedOut > 0 ? toE8(Number(ch.expectedOut).toFixed(8)) : BigInt(q.o)
    return ok({
      swap_id: id,
      route: q.r,
      route_name: ROUTE_NAMES[q.r],
      from: from.id,
      to: to.id,
      deposit: depositOf(ch),
      amount_out: fromE8(expectedE8),
      min_amount_out: fromE8(minE8(BigInt(q.o), q.s)),
      rate_locked: !UNLOCKED_RATE.has(q.r),
      destination: ch.dest,
      refund_address: ch.refundAddr || null,
      integrator_fee: fee ? { bps: fee.bps, recipient: q.fr, paid_by: q.r, merit_share_bps: 0 } : null,
      status_url: `${SITE}/api/v1/swaps/${id}`,
      track_url: `${SITE}/tx/${id}`,
    }, 201)
  } catch (e) { return asResponse(e) }
}
