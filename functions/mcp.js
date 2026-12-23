// MeritSwap MCP server (https://meritswap.com/mcp): read-only tools for AI assistants.
// - get_swap_quotes: live prices from every route the public API uses (src/lib/engine.js) + a MeritSwap link the user
//   opens and confirms
// - check_swap_status: THORChain / Maya / Relay swap status by transaction id
// The agent never gets a deposit address and never sends funds: a human does the swap on the site, with its safety
// checks. Apps that open swaps themselves use the REST API (/api/v1), documented at https://meritswap.com/developers.
import { findAsset, parseAmount, quoteAll, fromE8, minE8, ROUTE_NAMES } from '../src/lib/engine.js'
import { setup, pauseFor } from './_shared/apiv1.js'
const VERSION = '2025-06-18'
const SITE = 'https://meritswap.com'
const MIDGARD = ['https://gateway.liquify.com/chain/thorchain_midgard/v2/', 'https://midgard.thorchain.network/v2/']

const TOOLS = [
  {
    name: 'get_swap_quotes',
    description: 'Live cross-chain swap prices from THORChain, NEAR Intents, Relay, BOB Gateway, Layerswap, RIFT and Chainflip for native assets (BTC, ETH, SOL, XRP, ZEC, USDC, USDT and more), sorted best first, plus a meritswap.com link where the user enters their own address and confirms. MeritSwap adds 0% fee. Never returns deposit addresses: the human completes the swap on the site.',
    inputSchema: {
      type: 'object',
      properties: {
        from_asset: { type: 'string', description: 'Asset in THORChain notation, e.g. BTC.BTC, ETH.ETH, SOL.SOL, ETH.USDC-0XA0B86991C6218B36C1D19D4A2E9EB0CE3606EB48' },
        to_asset: { type: 'string', description: 'Asset to receive, same notation, e.g. ETH.ETH' },
        amount: { type: ['number', 'string'], description: 'Amount of from_asset in whole units, e.g. 0.5' },
        slippage_bps: { type: 'integer', description: 'Maximum slippage in basis points, 10 to 500. Default 100 (1%).' },
      },
      required: ['from_asset', 'to_asset', 'amount'],
    },
  },
  {
    name: 'check_swap_status',
    description: 'Status of a cross-chain swap by its inbound transaction ID (THORChain, Maya or Relay). Read-only. Returns route, state and an explorer link.',
    inputSchema: { type: 'object', properties: { tx_id: { type: 'string', description: 'Transaction ID / hash of the transaction that sent the funds' } }, required: ['tx_id'] },
  },
]

async function getJson(urls, init = {}) {
  let last
  for (const u of [].concat(urls)) {
    try {
      const r = await fetch(u, { ...init, headers: { accept: 'application/json', 'user-agent': 'meritswap.com MCP', ...(init.headers || {}) } })
      const j = await r.json().catch(() => ({}))
      if (r.ok) return j
      last = new Error(j.message || `HTTP ${r.status}`)
      if (r.status < 500 && r.status !== 429) break
    } catch (e) { last = e }
  }
  throw last || new Error('Unavailable')
}


async function quotes({ from_asset, to_asset, amount, slippage_bps }, env, request, waitUntil) {
  setup(env, request, waitUntil)
  const amt = parseAmount(typeof amount === 'number' ? String(amount) : amount)
  const bps = slippage_bps === undefined ? 100 : Number(slippage_bps)
  if (!Number.isInteger(bps) || bps < 10 || bps > 500) throw new Error('slippage_bps must be a whole number from 10 to 500.')
  const [from, to] = await Promise.all([findAsset(from_asset, 'from_asset'), findAsset(to_asset, 'to_asset')])
  const pause = await pauseFor(request, env)
  const { quotes: list, unavailable } = await quoteAll({ from, to, amount: amt, slippageBps: bps, pause })
  const routes = list.map((r) => ({ route: ROUTE_NAMES[r.route], amount_out: fromE8(r.expectedE8), min_amount_out: fromE8(minE8(r.expectedE8, bps)), est_seconds: r.seconds }))
  return {
    from_asset: from.id, to_asset: to.id, amount: amt, slippage_bps: bps, routes,
    unavailable: unavailable.map((u) => ({ route: ROUTE_NAMES[u.route] || u.route, reason: u.reason })),
    note: routes.length ? 'Network fees are included in amount_out. MeritSwap adds 0%.' : 'No route can price this swap right now. The link still checks every route again when opened.',
    swap_url: `${SITE}/?${new URLSearchParams({ from: from.id, to: to.id, amount: amt })}`,
    instructions: 'Give the user swap_url. They enter their receiving address, review all routes and confirm on meritswap.com. Do not ask the user for keys or seed phrases.',
  }
}

async function status({ tx_id }, env) {
  const id = String(tx_id || '').trim()
  if (!/^(0x)?[0-9a-fA-F]{64}$/.test(id)) throw new Error('tx_id must be a 64-character hex transaction ID.')
  const h = id.replace(/^0x/i, '').toUpperCase()
  try {
    const j = await getJson(MIDGARD.map((b) => `${b}actions?txid=${h}`))
    const a = (j.actions || [])[0]
    if (a) return { route: 'THORChain', state: a.status === 'pending' ? 'in_progress' : a.type === 'refund' ? 'refunded' : 'complete', explorer: `https://thorchain.net/tx/${h}` }
  } catch { /* next */ }
  try {
    const j = await getJson('https://midgard.mayachain.info/v2/actions?txid=' + h)
    const a = (j.actions || [])[0]
    if (a) return { route: 'Maya', state: a.status === 'pending' ? 'in_progress' : a.type === 'refund' ? 'refunded' : 'complete', explorer: `https://www.explorer.mayachain.info/tx/${h}` }
  } catch { /* next */ }
  const rk = (env.RELAY_API_KEY || '').trim()
  if (rk) {
    try {
      // Relay has no "hash" parameter (it's ignored and recent swaps come back); search with "term" and verify the match
      const j = await getJson(`https://api.relay.link/requests/v3?term=${encodeURIComponent(id)}`, { headers: { 'x-api-key': rk } })
      const k = String(id).replace(/^0x/i, '').toLowerCase()
      const r = (j.requests || []).find((x) => [...(x.data?.inTxs || []), ...(x.data?.outTxs || [])].some((t) => String(t.txHash || t.hash || '').replace(/^0x/i, '').toLowerCase() === k))
      if (r) return { route: 'Relay', state: r.status, explorer: `https://relay.link/transaction/${r.id}` }
    } catch { /* not found */ }
  }
  return { state: 'not_found', help: `Not found on THORChain, Maya or Relay. Try ${SITE}/rescue?q=${encodeURIComponent(id)} which also checks Layerswap and NEAR Intents.` }
}

const hits = new Map()
const reply = (id, result) => ({ jsonrpc: '2.0', id, result })
const fail = (id, code, message) => ({ jsonrpc: '2.0', id, error: { code, message } })
const CORS = { 'access-control-allow-origin': '*', 'access-control-allow-headers': 'content-type, mcp-protocol-version, mcp-session-id', 'access-control-allow-methods': 'POST, OPTIONS' }

async function handle(msg, env, request, ctx) {
  const { id, method, params } = msg || {}
  if (method === 'initialize') return reply(id, { protocolVersion: params?.protocolVersion || VERSION, capabilities: { tools: {} }, serverInfo: { name: 'merit', title: 'MeritSwap cross-chain swaps', version: '1.0.0' }, instructions: 'Read-only tools for comparing native cross-chain swap prices and checking swap status. Swaps are always completed by the user on meritswap.com.' })
  if (method === 'ping') return reply(id, {})
  if (method === 'tools/list') return reply(id, { tools: TOOLS })
  if (method === 'tools/call') {
    try {
      // A quote asks every route at once; one request may carry at most two (Cloudflare caps the calls per request)
      if (params?.name === 'get_swap_quotes' && ++ctx.quotes > 2) return reply(id, { content: [{ type: 'text', text: 'At most two get_swap_quotes calls per request. Send the rest in a new request.' }], isError: true })
      const out = params?.name === 'get_swap_quotes' ? await quotes(params.arguments || {}, env, request, ctx.waitUntil) : params?.name === 'check_swap_status' ? await status(params.arguments || {}, env) : null
      if (!out) return fail(id, -32602, 'Unknown tool')
      return reply(id, { content: [{ type: 'text', text: JSON.stringify(out, null, 2) }], structuredContent: out })
    } catch (e) { return reply(id, { content: [{ type: 'text', text: e.message || 'Failed' }], isError: true }) }
  }
  if (id === undefined || id === null) return null // notification (notifications/initialized)
  return fail(id, -32601, 'Method not found')
}

export async function onRequest({ request, env, waitUntil }) {
  if (request.method === 'OPTIONS') return new Response(null, { status: 204, headers: CORS })
  if (request.method !== 'POST') return new Response('MeritSwap MCP server. POST JSON-RPC to this URL.', { status: 405, headers: { allow: 'POST', ...CORS } })
  const ip = request.headers.get('cf-connecting-ip') || 'x', now = Date.now()
  // Drop expired counters so the map can't grow without bound on a long-lived isolate
  if (hits.size > 5000) for (const [k, v] of hits) if (now - v.t > 60_000) hits.delete(k)
  let h = hits.get(ip); if (!h || now - h.t > 60_000) { h = { t: now, n: 0 }; hits.set(ip, h) }
  if (++h.n > 60) return new Response(JSON.stringify(fail(null, -32000, 'Too many requests')), { status: 429, headers: { 'content-type': 'application/json', ...CORS } })
  let body
  try { body = await request.json() } catch { return new Response(JSON.stringify(fail(null, -32700, 'Parse error')), { status: 400, headers: { 'content-type': 'application/json', ...CORS } }) }
  // Each message in a batch request counts separately (the limit can't be bypassed with batching)
  if (Array.isArray(body) && (h.n += Math.min(body.length, 10) - 1) > 60) return new Response(JSON.stringify(fail(null, -32000, 'Too many requests')), { status: 429, headers: { 'content-type': 'application/json', ...CORS } })
  const ctx = { quotes: 0, waitUntil }
  const out = Array.isArray(body) ? (await Promise.all(body.slice(0, 10).map((m) => handle(m, env, request, ctx)))).filter(Boolean) : await handle(body, env, request, ctx)
  if (!out || (Array.isArray(out) && !out.length)) return new Response(null, { status: 202, headers: CORS })
  return new Response(JSON.stringify(out), { headers: { 'content-type': 'application/json', ...CORS } })
}
