// GET /api/v1/quote?from=BTC.BTC&to=ETH.ETH&amount=0.1[&slippage_bps=100]
// Live prices from every route that can carry the swap, best first. Each price comes with a quote_id that
// POST /api/v1/swaps accepts for two minutes.
import { findAsset, parseAmount, parseSlippage, quoteAll, fromE8, minE8, ROUTE_NAMES } from '../../../src/lib/engine.js'
import { setup, ok, asResponse, overLimit, limitedResponse, preflight, pauseFor, signQuote, canSign, QUOTE_TTL_MS } from '../../_shared/apiv1.js'

export const onRequestOptions = preflight

export async function onRequestGet({ request, env, waitUntil }) {
  if (overLimit(request, 'quote', 30)) return limitedResponse()
  try {
    setup(env, request, waitUntil)
    const q = new URL(request.url).searchParams
    // Cheap checks first: bad input is answered without asking any route
    const amount = parseAmount(q.get('amount'))
    const slippageBps = parseSlippage(q.get('slippage_bps'))
    const [from, to] = await Promise.all([findAsset(q.get('from'), 'from'), findAsset(q.get('to'), 'to')])
    const pause = await pauseFor(request, env)
    const { quotes, unavailable } = await quoteAll({ from, to, amount, slippageBps, pause })
    const expires = Date.now() + QUOTE_TTL_MS
    const signing = canSign(env)
    const out = await Promise.all(quotes.map(async (r) => ({
      route: r.route,
      route_name: ROUTE_NAMES[r.route],
      amount_out: fromE8(r.expectedE8),
      min_amount_out: fromE8(minE8(r.expectedE8, slippageBps)),
      est_seconds: r.seconds,
      quote_id: signing ? await signQuote(env, { v: 1, r: r.route, f: from.id, t: to.id, a: amount, s: slippageBps, o: r.expectedE8.toString(), x: expires }) : null,
    })))
    return ok({
      from: from.id, to: to.id, amount, slippage_bps: slippageBps,
      merit_fee_bps: 0,
      expires_at: new Date(expires).toISOString(),
      quotes: out,
      unavailable,
    })
  } catch (e) { return asResponse(e) }
}
