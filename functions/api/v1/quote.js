// GET /api/v1/quote?from=BTC.BTC&to=ETH.ETH&amount=0.1[&slippage_bps=100][&fee_bps=30&fee_address=0x…&fee_thorname=you]
// Live prices from every route that can carry the swap, best first. Each price comes with a quote_id that
// POST /api/v1/swaps accepts for two minutes.
import { findAsset, parseAmount, parseSlippage, parseFee, quoteAll, fromE8, minE8, toE8, ROUTE_NAMES, UNLOCKED_RATE } from '../../../src/lib/engine.js'
import { setup, ok, asResponse, overLimit, limitedResponse, preflight, pauseFor, signQuote, canSign, QUOTE_TTL_MS } from '../../_shared/apiv1.js'

export const onRequestOptions = preflight

// What the integrator fee means for one quote: the fee asked for, the part the route pays to the caller, and where.
// The fee is taken from the input (RIFT: from the output, in the coin received); amount_out is already net of it.
function feeOut(r, fee, amount, from, to) {
  return {
    bps: fee.bps,
    amount: r.feeOutE8 ? fromE8(r.feeOutE8) : fromE8((toE8(amount) * BigInt(fee.bps)) / 10_000n),
    asset: r.feeOutE8 ? to.id : from.id,
    recipient: r.feeRecipient,
    paid_by: r.route,
    your_share_bps: r.feeShareBps ?? fee.bps,
    merit_share_bps: 0,
  }
}

export async function onRequestGet({ request, env, waitUntil }) {
  if (overLimit(request, 'quote', 30)) return limitedResponse()
  try {
    setup(env, request, waitUntil)
    const q = new URL(request.url).searchParams
    // Cheap checks first: bad input is answered without asking any route
    const amount = parseAmount(q.get('amount'))
    const slippageBps = parseSlippage(q.get('slippage_bps'))
    // Optional integrator fee: paid by the route to the caller's address, Merit takes no share
    const fee = parseFee({ bps: q.get('fee_bps'), near: q.get('fee_near_account'), evm: q.get('fee_evm_address'), thorname: q.get('fee_thorname'), address: q.get('fee_address'), btc: q.get('fee_btc_address') })
    const [from, to] = await Promise.all([findAsset(q.get('from'), 'from'), findAsset(q.get('to'), 'to')])
    const pause = await pauseFor(request, env)
    const { quotes, unavailable } = await quoteAll({ from, to, amount, slippageBps, pause, fee })
    const expires = Date.now() + QUOTE_TTL_MS
    const signing = canSign(env)
    const out = await Promise.all(quotes.map(async (r) => ({
      route: r.route,
      route_name: ROUTE_NAMES[r.route],
      amount_out: fromE8(r.expectedE8),
      min_amount_out: fromE8(minE8(r.expectedE8, slippageBps)),
      est_seconds: r.seconds,
      rate_locked: !UNLOCKED_RATE.has(r.route),
      ...(fee ? { integrator_fee: feeOut(r, fee, amount, from, to) } : {}),
      quote_id: signing ? await signQuote(env, { v: 1, r: r.route, f: from.id, t: to.id, a: amount, s: slippageBps, o: r.expectedE8.toString(), x: expires, ...(fee ? { fb: fee.bps, fr: r.feeRecipient } : {}) }) : null,
    })))
    return ok({
      from: from.id, to: to.id, amount, slippage_bps: slippageBps,
      merit_fee_bps: 0,
      integrator_fee_bps: fee ? fee.bps : 0,
      expires_at: new Date(expires).toISOString(),
      quotes: out,
      unavailable,
    })
  } catch (e) { return asResponse(e) }
}
