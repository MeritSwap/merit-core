// Merit MCP server (https://meritswap.com/mcp): read-only tools for AI assistants.
// - get_swap_quotes: live prices from THORChain and NEAR Intents + a Merit link the user opens and confirms
// - check_swap_status: THORChain / Maya / Relay swap status by transaction id
// The agent never gets a deposit address and never sends funds: a human does the swap on the site, with its safety checks.
const VERSION = '2025-06-18'
const SITE = 'https://meritswap.com'
const THORNODE = ['https://gateway.liquify.com/chain/thorchain_api/', 'https://thornode.thorchain.network/']
const MIDGARD = ['https://gateway.liquify.com/chain/thorchain_midgard/v2/', 'https://midgard.thorchain.network/v2/']
const NEAR_CHAIN = { BTC: 'btc', ETH: 'eth', BSC: 'bsc', BASE: 'base', AVAX: 'avax', SOL: 'sol', XRP: 'xrp', DOGE: 'doge', LTC: 'ltc', BCH: 'bch', TRON: 'tron', ZEC: 'zec', ARB: 'arb' }

const TOOLS = [
  {
    name: 'get_swap_quotes',
    description: 'Live cross-chain swap prices from THORChain and NEAR Intents for native assets (BTC, ETH, SOL, XRP, USDC, USDT and more), sorted best first, plus a meritswap.com link where the user reviews the routes, enters their own address and confirms. Merit adds 0% fee. Never returns deposit addresses: the human completes the swap on the site.',
    inputSchema: {
      type: 'object',
      properties: {
        from_asset: { type: 'string', description: 'Asset in THORChain notation, e.g. BTC.BTC, ETH.ETH, SOL.SOL, ETH.USDC-0XA0B86991C6218B36C1D19D4A2E9EB0CE3606EB48' },
        to_asset: { type: 'string', description: 'Asset to receive, same notation, e.g. ETH.ETH' },
        amount: { type: 'number', description: 'Amount of from_asset in whole units, e.g. 0.5' },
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

const ASSET = /^[A-Z0-9]{2,6}\.[A-Z0-9._-]{1,80}$/
function parse(id) {
  const [chain, rest] = id.split('.')
  const [symbol, addr] = rest.split('-')
  return { chain, symbol, address: addr ? addr.toLowerCase() : '' }
}

async function thorQuote(from, to, amount) {
  const p = new URLSearchParams({ from_asset: from, to_asset: to, amount: String(Math.round(amount * 1e8)), streaming_interval: '1', streaming_quantity: '0', affiliate: 'merit', affiliate_bps: '0' })
  const q = await getJson(THORNODE.map((b) => `${b}thorchain/quote/swap?${p}`))
  return { route: 'THORChain', amount_out: Number(q.expected_amount_out) / 1e8, est_seconds: q.total_swap_seconds }
}

async function nearQuote(from, to, amount, env) {
  const k = (env.NEAR_INTENTS_JWT || '').trim()
  const auth = !k ? {} : /^eyJ/.test(k) ? { Authorization: `Bearer ${k}` } : { 'X-API-Key': k }
  const list = await getJson('https://1click.chaindefuser.com/v0/tokens', { headers: auth })
  const find = (a) => { const x = parse(a); return list.find((t) => t.blockchain === NEAR_CHAIN[x.chain] && t.symbol.toUpperCase() === x.symbol && (x.address ? (t.contractAddress || '').toLowerCase() === x.address : !t.contractAddress)) }
  const fa = find(from), ta = find(to)
  if (!fa || !ta) throw new Error('pair not on NEAR Intents')
  const [i, f = ''] = String(amount).split('.')
  const base = (BigInt(i || '0') * 10n ** BigInt(fa.decimals) + BigInt((f + '0'.repeat(fa.decimals)).slice(0, fa.decimals) || '0')).toString()
  const res = await getJson('https://1click.chaindefuser.com/v0/quote', {
    method: 'POST', headers: { 'content-type': 'application/json', ...auth },
    body: JSON.stringify({ dry: true, swapType: 'EXACT_INPUT', slippageTolerance: 100, originAsset: fa.assetId, depositType: 'ORIGIN_CHAIN', destinationAsset: ta.assetId, amount: base, recipient: 'intents.near', recipientType: 'INTENTS', refundTo: 'intents.near', refundType: 'INTENTS', deadline: new Date(Date.now() + 1800e3).toISOString(), referral: 'merit' }),
  })
  return { route: 'NEAR Intents', amount_out: Number(res.quote?.amountOutFormatted), est_seconds: res.quote?.timeEstimate }
}

async function quotes({ from_asset, to_asset, amount }, env) {
  const from = String(from_asset || '').toUpperCase(), to = String(to_asset || '').toUpperCase(), amt = Number(amount)
  if (!ASSET.test(from) || !ASSET.test(to) || from === to) throw new Error('Use THORChain asset notation for both assets, e.g. BTC.BTC and ETH.ETH.')
  if (!(amt > 0) || amt > 1e9) throw new Error('amount must be a positive number.')
  const settled = await Promise.allSettled([thorQuote(from, to, amt), nearQuote(from, to, amt, env)])
  const routes = settled.filter((s) => s.status === 'fulfilled' && s.value.amount_out > 0).map((s) => s.value).sort((a, b) => b.amount_out - a.amount_out)
  const link = `${SITE}/swap?${new URLSearchParams({ from, to, amount: String(amt) })}`
  return {
    from_asset: from, to_asset: to, amount: amt, routes,
    note: routes.length ? 'Network fees are included in amount_out. Merit adds 0%. The site also compares Chainflip, Relay, Maya, BOB Gateway and Layerswap, so the final best price may differ.' : 'No THORChain or NEAR Intents price right now. The link still compares every other route on the site.',
    swap_url: link,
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

async function handle(msg, env) {
  const { id, method, params } = msg || {}
  if (method === 'initialize') return reply(id, { protocolVersion: params?.protocolVersion || VERSION, capabilities: { tools: {} }, serverInfo: { name: 'merit', title: 'Merit cross-chain swaps', version: '1.0.0' }, instructions: 'Read-only tools for comparing native cross-chain swap prices and checking swap status. Swaps are always completed by the user on meritswap.com.' })
  if (method === 'ping') return reply(id, {})
  if (method === 'tools/list') return reply(id, { tools: TOOLS })
  if (method === 'tools/call') {
    try {
      const out = params?.name === 'get_swap_quotes' ? await quotes(params.arguments || {}, env) : params?.name === 'check_swap_status' ? await status(params.arguments || {}, env) : null
      if (!out) return fail(id, -32602, 'Unknown tool')
      return reply(id, { content: [{ type: 'text', text: JSON.stringify(out, null, 2) }], structuredContent: out })
    } catch (e) { return reply(id, { content: [{ type: 'text', text: e.message || 'Failed' }], isError: true }) }
  }
  if (id === undefined || id === null) return null // notification (notifications/initialized)
  return fail(id, -32601, 'Method not found')
}

export async function onRequest({ request, env }) {
  if (request.method === 'OPTIONS') return new Response(null, { status: 204, headers: CORS })
  if (request.method !== 'POST') return new Response('Merit MCP server. POST JSON-RPC to this URL.', { status: 405, headers: { allow: 'POST', ...CORS } })
  const ip = request.headers.get('cf-connecting-ip') || 'x', now = Date.now()
  let h = hits.get(ip); if (!h || now - h.t > 60_000) { h = { t: now, n: 0 }; hits.set(ip, h) }
  if (++h.n > 60) return new Response(JSON.stringify(fail(null, -32000, 'Too many requests')), { status: 429, headers: { 'content-type': 'application/json', ...CORS } })
  let body
  try { body = await request.json() } catch { return new Response(JSON.stringify(fail(null, -32700, 'Parse error')), { status: 400, headers: { 'content-type': 'application/json', ...CORS } }) }
  // Each message in a batch request counts separately (the limit can't be bypassed with batching)
  if (Array.isArray(body) && (h.n += Math.min(body.length, 10) - 1) > 60) return new Response(JSON.stringify(fail(null, -32000, 'Too many requests')), { status: 429, headers: { 'content-type': 'application/json', ...CORS } })
  const out = Array.isArray(body) ? (await Promise.all(body.slice(0, 10).map((m) => handle(m, env)))).filter(Boolean) : await handle(body, env)
  if (!out || (Array.isArray(out) && !out.length)) return new Response(null, { status: 202, headers: CORS })
  return new Response(JSON.stringify(out), { headers: { 'content-type': 'application/json', ...CORS } })
}
