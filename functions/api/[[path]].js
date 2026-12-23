// Cloudflare Pages Function: forwards /api/* requests to the swap services.
// Cloudflare equivalent of the vercel.json rewrites + api/ functions on Vercel.
// Keys are set in Cloudflare under Settings → Variables and Secrets (NEAR_INTENTS_JWT, RELAY_API_KEY);
// they never reach the browser.

import { isInternal } from '../_shared/internal-mark.js'
import { openTag, sealOf, bobQuoteMark, bobQuoteOk } from '../_shared/short.js'

// Ordered address list per service: if the first returns 429/5xx, the next is tried.
// THORChain's own official endpoints back up Liquify (Liquify applies a daily per-IP quota, and since
// Cloudflare's egress IPs are shared with other sites, the quota can run out quickly).
const UPSTREAM = {
  thornode: ['https://gateway.liquify.com/chain/thorchain_api/', 'https://thornode.thorchain.network/'],
  midgard: ['https://gateway.liquify.com/chain/thorchain_midgard/', 'https://midgard.thorchain.network/'],
  // Second source for deposit address verification: THORNodes operated independently of Liquify.
  // 2026-11-30: the Redacted node went down (Cloudflare 1016) and THORChain's own address doesn't resolve in DNS;
  // THORWallet's node was moved first, the others are tried as fallbacks if they come back.
  thornode2: ['https://thorchain-thornode-lb-1.thorwallet.org/', 'https://api.redacted.money/', 'https://thornode.thorchain.network/'],
  mayanode: ['https://mayanode.mayachain.info/mayachain/'],
  mayamidgard: ['https://midgard.mayachain.info/v2/'],
  memoless: ['https://api.thorchain.org/memoless/api/v1/'],
  prices: ['https://api.coingecko.com/api/v3/'],
  cfrpc: ['https://rpc.mainnet.chainflip.io/'],
  cf: ['https://chainflip-swap.chainflip.io/'],
  // Chainflip Broker as a Service: opens deposit channels under MeritSwap's broker account. Key CF_BROKER_KEY,
  // which BaaS wants inside the path (rpc/<key>); the browser never sees it.
  cfbroker: ['https://chainflip-broker.io/rpc/'],
  '1click': ['https://1click.chaindefuser.com/'],
  relay: ['https://api.relay.link/'],
  // Houdini (Private swap): the key and the compliance headers Houdini requires are added here
  houdini: ['https://api-partner.houdiniswap.com/'],
  // BOB Gateway (BTC → EVM tokens): key optional (BOB_API_KEY); if present, integrator pricing + higher limits
  bob: ['https://gateway-api-mainnet.gobob.xyz/'],
  // Layerswap (bridge with deposit addresses): key LAYERSWAP_API_KEY, added in the X-LS-APIKEY header
  layerswap: ['https://api.layerswap.io/'],
  // Rift (router with deposit addresses, into and out of Bitcoin): key RIFT_API_KEY, added in the x-api-key header.
  // The key also attributes the order to Merit.
  rift: ['https://api.rift.trade/'],
  // Aurora Intents reusable deposit addresses (NEAR Intents): key AURORA_INTENTS_KEY, Aurora wants it inside the path
  aurora: ['https://intents-api.aurora.dev/'],
  // DexScreener (Any token page): token liquidity, volume and age. Keyless, public API.
  dex: ['https://api.dexscreener.com/'],
  // GeckoTerminal (Any token page): trending tokens on a chain, pools by volume, token security info.
  // If COINGECKO_DEMO_KEY is set, CoinGecko's onchain endpoint (per-key quota); otherwise the public GeckoTerminal.
  gt: ['https://api.geckoterminal.com/api/v2/'],
}

// GET responses that are the same for everyone are cached briefly at the edge: faster, and it protects the quota.
// [service, path pattern, seconds] — anything that doesn't match (price quotes, swap status etc.) is never cached.
const CACHE = [
  ['midgard', /^v2\/pools$/, 30],
  ['thornode', /^thorchain\/inbound_addresses$/, 15],
  ['thornode2', /^thorchain\/vaults\/asgard$/, 10],
  ['thornode', /^thorchain\/mimir$/, 60],
  ['memoless', /^assets$/, 60],
  ['mayamidgard', /^pools$/, 30],
  ['prices', /^simple\/price$/, 60],
  ['cf', /^v2\/assets$/, 300],
  ['1click', /^v0\/tokens$/, 300],
  ['relay', /^chains$/, 600],
  ['houdini', /^v2\/tokens$/, 3600],
  ['bob', /^v4\/get-routes$/, 600],
  ['layerswap', /^api\/v2\/networks$/, 600],
  ['layerswap', /^api\/v2\/destinations$/, 300],
  ['layerswap', /^api\/v2\/limits$/, 60],
  ['relay', /^currencies\/v2$/, 600, 'post'],
  ['dex', /^latest\/dex\/search$/, 60],
  ['dex', /^tokens\/v1\//, 60],
  ['gt', /^networks\/[a-z0-9_-]+\/(trending_pools|pools)$/, 300],
  ['gt', /^networks\/[a-z0-9_-]+\/tokens\/0x[0-9a-f]{40}\/info$/, 1800],
]

// For services with a key, only the endpoints a swap needs are allowed, so the proxy can't be used for anything else
const ALLOWED = {
  // Public nodes are also limited to the endpoints the site uses: Merit must not become a free proxy for others
  thornode: [/^thorchain\/(inbound_addresses|mimir|vaults\/asgard|quote\/swap|quote\/limit|lastblock)$/, /^thorchain\/thorname\/[a-z0-9+_-]{1,30}$/],
  midgard: [/^v2\/(pools|actions)$/],
  mayanode: [/^(quote\/swap|vaults\/asgard|inbound_addresses)$/],
  mayamidgard: [/^(pools|actions|mayachain\/inbound_addresses)$/],
  memoless: [/^(assets|register|preflight|health)$/],
  prices: [/^simple\/price$/],
  houdini: [/^v2\/tokens$/, /^v2\/quotes$/, /^v2\/exchanges$/, /^v2\/orders\/[A-Za-z0-9_-]{6,64}$/],
  thornode2: [/^thorchain\/vaults\/asgard$/, /^thorchain\/inbound_addresses$/],
  '1click': [/^v0\/tokens$/, /^v0\/quote$/, /^v0\/status$/, /^v0\/deposit\/submit$/, /^v0\/orders$/, /^v0\/orders\/order_[A-Za-z0-9]{6,40}$/, /^v0\/orders\/order_[A-Za-z0-9]{6,40}\/cancel$/],
  bob: [/^v4\/get-routes$/, /^v4\/get-quote$/, /^v4\/create-order$/, /^v4\/get-order\/[A-Za-z0-9_-]{6,100}$/],
  // The swap list (GET api/v2/swaps: swaps of ALL users under our key) is never opened; a single swap by UUID only
  layerswap: [/^api\/v2\/(networks|destinations|limits|quote)$/, /^api\/v2\/swaps$/, /^api\/v2\/swaps\/by_transaction_hash\/[A-Za-z0-9]{40,100}$/, /^api\/v2\/swaps\/[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i],
  // Pricing, opening an order and one order by id. The order list (GET order) is never opened.
  rift: [/^quote$/, /^order$/, /^order\/[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i],
  relay: [/^chains$/, /^currencies\/v2$/, /^quote\/v2$/, /^requests\/v3$/, /^intents\/status\/v3$/],
  // enabled: whether a key is set (not forwarded upstream). Creating an address is POST only, status is GET only.
  aurora: [/^enabled$/, /^persistent-deposit-address$/, /^persistent-deposit-address-data$/, /^persistent-deposit-status$/],
  gt: [/^networks\/[a-z0-9_-]{2,24}\/(trending_pools|pools)$/, /^networks\/[a-z0-9_-]{2,24}\/tokens\/0x[0-9a-f]{40}\/info$/],
  // Chainflip's swap service: quotes, one swap's status, network info and opening a deposit channel (what the SDK uses)
  cf: [/^v2\/quote$/, /^v2\/swaps\/[A-Za-z0-9-]{1,80}$/, /^api\/(networkInfo|openSwapDepositChannel)$/],
  // Chainflip RPC: JSON-RPC POSTs to the root only; the methods are checked in cfRpcProblem
  cfrpc: [/^$/],
  // Chainflip broker: one JSON-RPC POST to the root; only opening a swap channel, checked in cfBrokerProblem
  cfbroker: [/^$/],
  dex: [/^latest\/dex\/search$/, /^tokens\/v1\/[a-z0-9-]{2,24}\/0x[0-9a-fA-F]{40}(,0x[0-9a-fA-F]{40}){0,29}$/],
}

// NEAR Intents: "Authorization: Bearer" if JWT, otherwise "X-API-Key"
function oneClickAuth(key) {
  const k = (key || '').trim()
  if (!k) return {}
  return /^eyJ[\w-]*\.[\w-]+\.[\w-]+$/.test(k) ? { Authorization: `Bearer ${k}` } : { 'X-API-Key': k }
}

// Regions where BOB Gateway is closed for compliance reasons (docs.gobob.xyz/gateway/faq, 2026-12-01).
// Integrators must apply the same restriction: BOB requests from these countries are never forwarded.
const BOB_BLOCKED = new Set(['AF', 'AL', 'BD', 'BY', 'KH', 'CF', 'CN', 'CU', 'CD', 'GN', 'HT', 'IR', 'IQ', 'LB', 'LY', 'ML', 'MM', 'NI', 'KP', 'PK', 'RU', 'RW', 'SO', 'SS', 'SD', 'SY', 'TZ', 'UG', 'GB', 'US', 'VE', 'YE', 'ZW'])
// In Ukraine: Crimea (43), Sevastopol (40), Donetsk (14), Luhansk (09), Kherson (65), Zaporizhzhia (23) — ISO 3166-2 codes
const BOB_BLOCKED_UA = new Set(['43', '40', '14', '09', '65', '23'])
export const bobBlocked = (cf) => !!cf && (BOB_BLOCKED.has(cf.country) || (cf.country === 'UA' && BOB_BLOCKED_UA.has(String(cf.regionCode || ''))))

// Limit-order cancel token: the server signs the order id when the order is created and returns the signature only
// to the browser that placed it. Cancelling requires it, so knowing an order id (e.g. from a shared tracking link)
// is not enough to cancel someone else's order. Key: ORDER_CANCEL_SECRET, or else the NEAR key (both server-only).
async function cancelToken(env, id) {
  const secret = (env.ORDER_CANCEL_SECRET || env.NEAR_INTENTS_JWT || '').trim()
  if (!secret || !id) return ''
  const key = await crypto.subtle.importKey('raw', new TextEncoder().encode(secret), { name: 'HMAC', hash: 'SHA-256' }, false, ['sign'])
  const sig = new Uint8Array(await crypto.subtle.sign('HMAC', key, new TextEncoder().encode('merit-cancel|' + id)))
  return btoa(String.fromCharCode(...sig.slice(0, 18))).replace(/\+/g, '-').replace(/\//g, '_')
}
function sameText(a, b) {
  if (typeof a !== 'string' || typeof b !== 'string' || a.length !== b.length) return false
  let d = 0
  for (let i = 0; i < a.length; i++) d |= a.charCodeAt(i) ^ b.charCodeAt(i)
  return d === 0
}

// Open-swap limit: at most OPEN_MAX deposit addresses / orders per IP per hour, across all routes.
// Prices and comparisons are never limited by this. Stops one connection from opening order after order without
// paying (it burns our partner keys' standing with Houdini / NEAR and fills the swap records).
// Counted in Cloudflare's cache (per data center, no KV quota) plus memory as a fallback.
export const OPEN_MAX = 16
const OPEN_WINDOW = 3600_000
// Chainflip RPC: read-only cf_* methods (what the SDK calls), and one deposit channel's record in Chainflip's chain state
// (DepositChannelLookup in any chain's pallet, src/lib/chainflipchain.js), at most 20 per batch. Returns a reason or ''.
const CF_CHANNEL_KEY = /^0x[0-9a-f]{32}db397b6d0226bbc6e7a5248767545cb6[0-9a-f]{56,120}$/
const cfChannelRead = (m) => m.method === 'state_getStorage' && Array.isArray(m.params) && m.params.length === 1 && CF_CHANNEL_KEY.test(m.params[0])
export function cfRpcProblem(method, body) {
  if (method !== 'POST' || !body) return 'method'
  let j
  try { j = JSON.parse(new TextDecoder().decode(body)) } catch { return 'body' }
  const list = Array.isArray(j) ? j : [j]
  if (!list.length || list.length > 20) return 'batch'
  return list.every((m) => m && typeof m.method === 'string' && (/^cf_[a-z_]{2,60}$/.test(m.method) || cfChannelRead(m))) ? '' : 'rpc method'
}
// Chainflip broker: exactly one call (the SDK sends it as a batch of one), opening a swap deposit channel, with no
// commission and no affiliates, so our broker key can't be used to run someone else's paid swaps. Only the public API's
// in-process calls (internal) may name one affiliate, an app's own account with at most 1%. Returns a reason or ''.
export function cfBrokerProblem(method, body, internal = false) {
  if (method !== 'POST' || !body) return 'method'
  let j
  try { j = JSON.parse(new TextDecoder().decode(body)) } catch { return 'body' }
  if (Array.isArray(j)) { if (j.length !== 1) return 'batch'; j = j[0] }
  if (!j || typeof j !== 'object') return 'body'
  if (j.method !== 'broker_request_swap_deposit_address' || !Array.isArray(j.params)) return 'rpc method'
  const commission = j.params[3], affiliates = j.params[6]
  if (commission != null && Number(commission) !== 0) return 'fees'
  if (affiliates == null) return ''
  if (!Array.isArray(affiliates)) return 'fees'
  if (affiliates.length === 0) return ''
  const a = affiliates[0]
  if (!internal || affiliates.length !== 1 || !/^cF[1-9A-HJ-NP-Za-km-z]{45,48}$/.test(a?.account || '') || !Number.isInteger(a?.bps) || a.bps < 1 || a.bps > 100) return 'fees'
  return ''
}
function isOpen(service, path, body) {
  if (service === 'cfbroker') return true
  if (service === 'houdini') return path === 'v2/exchanges'
  if (service === 'bob') return path === 'v4/create-order'
  if (service === 'layerswap') return path === 'api/v2/swaps'
  if (service === 'rift') return path === 'order'
  if (service === 'memoless') return path === 'register'
  if (service === 'aurora') return path === 'persistent-deposit-address'
  if (service === 'cf') return path === 'api/openSwapDepositChannel'
  if (service === '1click') {
    if (path === 'v0/orders') return true
    if (path !== 'v0/quote') return false
    try { return JSON.parse(new TextDecoder().decode(body)).dry === false } catch { return false }
  }
  return false
}
// THORChain's wallet-free deposit service sometimes answers prices but fails every new deposit. After MEMOLESS_FAILS
// server errors within MEMOLESS_WINDOW (in this data center) /api/memoless/health reports it as down, so the swap page
// pauses that route instead of letting people hit the error. One success clears it. Client errors (4xx) don't count.
const MEMOLESS_FAILS = 2
const MEMOLESS_WINDOW = 600
const memolessKey = (origin) => new Request(`${origin}/__memoless/fails`)
async function memolessFails(origin) {
  try { const h = await caches.default.match(memolessKey(origin)); if (h) { const j = await h.json(); return Array.isArray(j) ? j : [] } } catch { /* none */ }
  return []
}
async function memolessRecord(origin, ok) {
  const key = memolessKey(origin)
  if (ok) { await caches.default.delete(key).catch(() => {}); return }
  const now = Date.now()
  const list = (await memolessFails(origin)).filter((t) => now - t < MEMOLESS_WINDOW * 1000).concat(now).slice(-10)
  await caches.default.put(key, new Response(JSON.stringify(list), { headers: { 'content-type': 'application/json', 'cache-control': `max-age=${MEMOLESS_WINDOW}` } })).catch(() => {})
}

const opens = new Map()
export async function openLimited(request, url) {
  const ip = request.headers.get('cf-connecting-ip') || 'unknown'
  const now = Date.now()
  const h = [...new Uint8Array(await crypto.subtle.digest('SHA-256', new TextEncoder().encode('open|' + ip)))].slice(0, 12).map((b) => b.toString(16).padStart(2, '0')).join('')
  const key = new Request(`${url.origin}/__rl/open/${h}`)
  // Memory and cache hold the same list; whichever has seen more opens is used
  let list = opens.get(h) || []
  try { const hit = await caches.default.match(key); if (hit) { const c = await hit.json(); if (Array.isArray(c) && c.length > list.length) list = c } } catch { /* memory only */ }
  list = list.filter((t) => now - t < OPEN_WINDOW)
  if (list.length >= OPEN_MAX) return true
  list.push(now)
  opens.set(h, list)
  if (opens.size > 5000) for (const [k, v] of opens) if (!v.some((t) => now - t < OPEN_WINDOW)) opens.delete(k)
  try { await caches.default.put(key, new Response(JSON.stringify(list), { headers: { 'content-type': 'application/json', 'cache-control': 'max-age=3600' } })) } catch { /* memory only */ }
  return false
}

// Layerswap networks: name and tokens (symbol, contract, decimals) only; with a pair's token list, only those tokens
function lsTrim(nets, only) {
  const wanted = (n, t) => !only || only.some(([net, tok]) => net === n?.name && (tok.startsWith('native.')
    ? !t?.contract && String(t?.symbol || '').toUpperCase() === tok.slice(7)
    : String(t?.contract || '').toLowerCase() === tok))
  return nets
    .map((n) => ({ name: n?.name, tokens: (Array.isArray(n?.tokens) ? n.tokens : []).filter((t) => wanted(n, t)).map((t) => ({ symbol: t?.symbol, contract: t?.contract || null, decimals: t?.decimals })) }))
    .filter((n) => !only || n.tokens.length)
}
const lsReply = (nets, only, ttl) => new Response(JSON.stringify({ data: only ? lsTrim(nets, only) : nets }), {
  headers: { 'content-type': 'application/json', 'cache-control': ttl ? `public, max-age=${ttl}` : 'no-store' },
})
const json = (status, message) => new Response(JSON.stringify({ message }), { status, headers: { 'content-type': 'application/json' } })

// Requests from outside (the browser, or anyone calling this proxy directly) may never add a fee or change the
// referral tag: our keys must not let someone else run a paid swap service through Merit. Only the public API's
// in-process calls (marked internal) can carry an integrator fee, after its own checks. Returns a reason or ''.
const hasFee = (list) => Array.isArray(list) ? list.length > 0 : list != null
export function outsideFeeProblem(service, path, method, body, search) {
  if (service === 'bob' && path === 'v4/get-quote' && new URLSearchParams(search).has('affiliates')) return 'fees'
  if (method !== 'POST' || !body) return ''
  if (!['1click', 'relay', 'bob', 'rift', 'layerswap'].includes(service)) return ''
  let j
  try { j = JSON.parse(new TextDecoder().decode(body)) } catch { return 'body' }
  if (!j || typeof j !== 'object') return 'body'
  if (service === '1click') {
    if (path === 'v0/quote') return j.referral !== 'merit' ? 'referral' : hasFee(j.appFees) ? 'fees' : ''
    if (path === 'v0/orders') { const a = j.data?.attributes || {}; return hasFee(a.appFees) || (a.referral != null && a.referral !== 'merit') ? 'fees' : '' }
    return ''
  }
  // Rift: no integrator fee and no other integrator name (the key already names Merit)
  if (service === 'rift') return j.integrator_fee_bps != null || j.integrator_fee_recipient != null || j.integrator_id != null ? 'fees' : ''
  // Layerswap: no integrator fee, and never a sponsored fee (that would be charged to Merit's own account)
  if (service === 'layerswap') return hasFee(j.integrator_fee_splits) || Number(j.fee_sponsorship_percentage || 0) !== 0 ? 'fees' : ''
  if (service === 'relay') return hasFee(j.appFees) ? 'fees' : j.referrer != null && j.referrer !== 'meritswap.com' ? 'referral' : ''
  if (service === 'bob' && path === 'v4/create-order') {
    const list = j.onramp?.affiliates
    if (list == null) return ''
    if (!Array.isArray(list)) return 'fees'
    try { return list.some((a) => BigInt(a?.fee?.amount ?? 0) > 0n) ? 'fees' : '' } catch { return 'fees' }
  }
  return ''
}

// Simple request limit (per IP, per minute). Each Cloudflare server keeps its own counter; the goal is to make
// abuse (burning through our keys' quota) harder, never to get in the way of a normal user.
const LIMITS = { cfbroker: 30, '1click': 120, relay: 120, dex: 120, gt: 60, houdini: 30, bob: 120, layerswap: 120, rift: 120, aurora: 60, default: 600 }
const hits = new Map()
function limited(ip, service) {
  const max = LIMITS[service] || LIMITS.default
  const now = Date.now(), key = ip + '|' + (LIMITS[service] ? service : '*')
  let h = hits.get(key)
  if (!h || now - h.t > 60_000) { h = { t: now, n: 0 }; hits.set(key, h) }
  h.n++
  if (hits.size > 5000) for (const [k, v] of hits) if (now - v.t > 60_000) hits.delete(k)
  return h.n > max
}

export async function onRequest({ request, env, params, waitUntil }) {
  const [service, ...rest] = [].concat(params.path || [])
  const bases = UPSTREAM[service]
  if (!bases) return json(404, 'Not found')
  // Calls made in-process by the public API (functions/_shared/internal.js) skip the per-IP limits here:
  // the API has already applied its own limits to the real caller before making them.
  const internal = isInternal(request)
  if (!internal && limited(request.headers.get('cf-connecting-ip') || 'unknown', service)) return json(429, 'Too many requests. Please wait a minute and try again.')
  if (!['GET', 'POST'].includes(request.method)) return json(405, 'Method not allowed')
  if ((service === 'dex' || service === 'gt') && request.method !== 'GET') return json(405, 'Method not allowed')
  const path = rest.join('/')
  if (ALLOWED[service] && !ALLOWED[service].some((r) => r.test(path))) return json(404, 'Not found')
  if (service === 'bob' && bobBlocked(request.cf)) return json(451, 'BOB Gateway is not available in your region.')
  if (service === 'memoless' && path === 'health') {
    if (request.method !== 'GET') return json(405, 'Method not allowed')
    const now = Date.now()
    const recent = (await memolessFails(new URL(request.url).origin)).filter((t) => now - t < MEMOLESS_WINDOW * 1000)
    return new Response(JSON.stringify({ down: recent.length >= MEMOLESS_FAILS }), { headers: { 'content-type': 'application/json', 'cache-control': 'no-store' } })
  }
  // Limit orders: the list endpoint (orders of ALL users under our key) is never opened; only the create POST
  if (service === '1click' && path === 'v0/orders' && request.method !== 'POST') return json(404, 'Not found')
  if (service === '1click' && /\/cancel$/.test(path) && request.method !== 'POST') return json(404, 'Not found')
  if (service === 'layerswap' && path === 'api/v2/swaps' && request.method !== 'POST') return json(404, 'Not found')
  if (service === 'layerswap' && /^api\/v2\/swaps\/./.test(path) && request.method !== 'GET') return json(404, 'Not found')
  if (service === 'rift' && (path === 'quote' || path === 'order') && request.method !== 'POST') return json(404, 'Not found')
  if (service === 'rift' && /^order\/./.test(path) && request.method !== 'GET') return json(404, 'Not found')
  // Aurora: the key is appended to the end of the path (api/<endpoint>/<key>); the browser never sees it
  let upPath = path
  const url0 = new URL(request.url)
  if (service === 'aurora') {
    const k = (env.AURORA_INTENTS_KEY || '').trim()
    if (path === 'enabled') return new Response(JSON.stringify({ enabled: !!k }), { headers: { 'content-type': 'application/json', 'cache-control': 'no-store' } })
    if (!k) return json(503, 'NEAR Intents addresses are not configured.')
    if (path === 'persistent-deposit-address' && request.method !== 'POST') return json(404, 'Not found')
    if (path === 'persistent-deposit-status' && request.method !== 'GET') return json(404, 'Not found')
    // Single-address lookup only (?address=…): the list of every address under our key is never opened
    if (path === 'persistent-deposit-address-data' && (request.method !== 'GET' || !url0.searchParams.get('address'))) return json(404, 'Not found')
    upPath = `api/${path}/${encodeURIComponent(k)}`
  }
  // Chainflip broker: the key is the last part of the path (rpc/<key>); POST only, no query string
  if (service === 'cfbroker') {
    const k = (env.CF_BROKER_KEY || '').trim()
    if (!k) return json(503, 'Chainflip is not configured.')
    if (request.method !== 'POST' || url0.search) return json(405, 'Method not allowed')
    upPath = encodeURIComponent(k)
  }

  const url = new URL(request.url)
  const headers = { accept: request.headers.get('accept') || 'application/json' }
  const ct = request.headers.get('content-type')
  if (ct) headers['content-type'] = ct
  const client = request.headers.get('x-client-id')
  if (client) headers['x-client-id'] = client
  if (service === '1click') Object.assign(headers, oneClickAuth(env.NEAR_INTENTS_JWT))
  // CoinGecko rejects requests without a descriptive User-Agent with 403
  if (service === 'prices' || service === 'dex') headers['user-agent'] = 'meritswap.com (+https://meritswap.com)'
  let gtBases = null
  if (service === 'gt') {
    headers.accept = 'application/json'
    const k = (env.COINGECKO_DEMO_KEY || '').trim()
    if (k) { headers['x-cg-demo-api-key'] = k; gtBases = ['https://api.coingecko.com/api/v3/onchain/', ...bases] }
  }
  if (service === 'relay' && (env.RELAY_API_KEY || '').trim()) headers['x-api-key'] = env.RELAY_API_KEY.trim()
  if (service === 'bob') {
    headers['user-agent'] = 'meritswap.com (+https://meritswap.com)'
    const k = (env.BOB_API_KEY || '').trim()
    if (k) headers.authorization = `Bearer ${k}`
  }
  if (service === 'rift') {
    const k = (env.RIFT_API_KEY || '').trim()
    if (!k) return json(503, 'Rift is not configured.')
    headers['x-api-key'] = k
  }
  if (service === 'layerswap') {
    const k = (env.LAYERSWAP_API_KEY || '').trim()
    // Price endpoints work without a key; opening a swap and swap status need our key
    if (/^api\/v2\/swaps/.test(path) && !k) return json(503, 'Layerswap is not configured.')
    if (k) headers['X-LS-APIKEY'] = k
  }
  if (service === 'houdini') {
    const key = (env.HOUDINI_API_KEY || '').trim(), secret = (env.HOUDINI_API_SECRET || '').trim()
    if (!key || !secret) return json(503, 'Private swaps are not configured.')
    headers.authorization = `${key}:${secret}`
    // Houdini's mandatory compliance headers: only forwarded, never stored anywhere at Merit
    headers['x-user-ip'] = request.headers.get('cf-connecting-ip') || ''
    headers['x-user-agent'] = (request.headers.get('user-agent') || '').slice(0, 300)
    headers['x-user-timezone'] = (request.headers.get('x-user-timezone') || 'UTC').slice(0, 64)
  }

  const body = request.method === 'POST' ? await request.arrayBuffer() : undefined
  if (!internal && outsideFeeProblem(service, path, request.method, body, url0.search)) return json(403, 'This request is not allowed through meritswap.com.')
  if (service === 'cfrpc' && cfRpcProblem(request.method, body)) return json(403, 'This request is not allowed through meritswap.com.')
  if (service === 'cfbroker' && cfBrokerProblem(request.method, body, internal)) return json(403, 'This request is not allowed through meritswap.com.')
  // Cancelling a limit order needs the token its creator received (see cancelToken)
  if (service === '1click' && /\/cancel$/.test(path)) {
    const id = path.split('/')[2] || ''
    const want = await cancelToken(env, id)
    if (!want || !sameText(request.headers.get('x-merit-cancel') || '', want)) return json(403, 'This order can only be canceled from the browser it was placed in.')
  }
  // Opening a swap (a real deposit address / order, not a price) is limited per connection: see openLimited
  if (!internal && body && isOpen(service, path, body) && (await openLimited(request, url))) {
    return json(429, `Too many open swaps from your connection (${OPEN_MAX} per hour). Please complete one or wait for it to expire, then try again.`)
  }
  // Layerswap network list for one pair: "?only=NETWORK~0xcontract" or "NETWORK~native.SYMBOL" (src/lib/layerswap.js).
  // Upstream is asked for the full list (it has no filter); only the requested tokens are sent back.
  let lsOnly = null
  if (service === 'layerswap' && path === 'api/v2/networks' && url.searchParams.has('only')) {
    const items = String(url.searchParams.get('only') || '').split(',')
    if (items.length > 4 || !items.every((x) => /^[A-Z0-9_]{3,40}~(?:native\.[A-Z0-9.]{1,20}|0x[0-9a-f]{40}|[0-9a-z]{32,44})$/.test(x))) return json(400, 'Bad token list')
    lsOnly = items.map((x) => x.split('~'))
  }
  // The full trimmed list is kept at the edge under the plain address; a pair's request is answered from it when it's there
  const lsFullKey = service === 'layerswap' && path === 'api/v2/networks' ? new Request(`${url.origin}${url.pathname}`, { method: 'GET' }) : null
  if (lsOnly && !internal) {
    const full = await caches.default.match(lsFullKey).then((h) => h && h.json()).catch(() => null)
    if (Array.isArray(full?.data)) return lsReply(full.data, lsOnly, 600)
  }
  // GETs are cached by URL; "static" POSTs such as token lists (Relay currencies) by a digest of the body
  const rule = CACHE.find(([sv, re]) => sv === service && re.test(path))
  // In-process calls from the public API skip the edge cache: a cache read and write would each count against the
  // request's subrequest limit, and the API keeps its own copy of the slow-changing lists (functions/_shared/meta.js)
  const ttl = !internal && rule && (request.method === 'GET' || rule[3] === 'post') ? rule[2] : 0
  let cacheKey = null
  if (ttl) {
    const k = new URL(url.toString())
    if (body) {
      const h = await crypto.subtle.digest('SHA-256', body)
      k.searchParams.set('__b', [...new Uint8Array(h)].map((b) => b.toString(16).padStart(2, '0')).join(''))
    }
    cacheKey = new Request(k.toString(), { method: 'GET' })
  }
  if (cacheKey) {
    const hit = await caches.default.match(cacheKey)
    if (hit) return hit
  }

  // Try in order: on quota (429) or server error (5xx), move to the fallback address.
  // The CoinGecko key can also be refused with 401/403 (monthly cap reached): then fall back to keyless GeckoTerminal.
  let r, used = ''
  for (const base of gtBases || bases) {
    used = base
    try {
      // If the verification node doesn't answer, don't keep the user waiting: move to the next address after 8 s
      // The wallet-free deposit service can hang for a minute when it's failing: give up after 20 s
      const signal = service === 'thornode2' ? AbortSignal.timeout(8000) : service === 'memoless' && request.method === 'POST' ? AbortSignal.timeout(20000) : undefined
      r = await fetch(base + upPath + (lsOnly ? '' : url.search), { method: request.method, headers, body, signal })
      if (r.status !== 429 && r.status < 500 && !(gtBases && base === gtBases[0] && (r.status === 401 || r.status === 403))) break
    } catch {
      r = new Response(JSON.stringify({ message: 'Upstream unreachable' }), { status: 502, headers: { 'content-type': 'application/json' } })
    }
  }
  if (service === 'memoless' && (path === 'register' || path === 'preflight') && request.method === 'POST' && (r.ok || r.status >= 500)) {
    waitUntil(memolessRecord(url.origin, r.ok))
  }
  // Every route answers JSON. Anything else (an HTML error page from a gateway, say) goes out as plain text, so an
  // upstream page can never run as a page on meritswap.com
  const upType = r.headers.get('content-type') || 'application/json'
  const out = new Headers({ 'content-type': /json/i.test(upType) ? upType : 'text/plain; charset=utf-8' })
  // Which upstream host answered: lets the browser check that its two vault sources really are different operators
  try { out.set('x-upstream', new URL(used).host) } catch { /* no upstream */ }
  out.set('cache-control', ttl && r.ok ? `public, max-age=${ttl}` : 'no-store')
  // A newly created limit order: add the cancel token for the browser that placed it
  if (service === '1click' && path === 'v0/orders' && request.method === 'POST' && r.ok) {
    const j = await r.json().catch(() => null)
    if (j?.data?.id) j.meta = { ...(j.meta || {}), meritCancel: await cancelToken(env, String(j.data.id)) }
    return new Response(JSON.stringify(j), { status: r.status, headers: out })
  }
  // A newly created BOB Gateway order: add the open tag, so the swap record can prove the order was opened through Merit.
  // If it was opened with a quote BOB really gave (marked below), also seal its deposit address to that quote's recipient.
  if (service === 'bob' && path === 'v4/create-order' && request.method === 'POST' && r.ok) {
    const j = await r.json().catch(() => null)
    if (!j) return json(502, 'BOB Gateway returned an unreadable order.')
    const id = j.onramp?.order_id || j.onramp?.orderId
    if (id) j.merit_open = await openTag(env, 'bob', String(id))
    let sent = null
    try { sent = JSON.parse(new TextDecoder().decode(body))?.onramp } catch { sent = null }
    const dep = j.onramp?.address
    if (sent && typeof sent.recipient === 'string' && typeof dep === 'string' && dep && await bobQuoteOk(env, sent, request.headers.get('x-merit-q') || '')) {
      j.merit_seal = await sealOf(env, 'bob', dep, sent.recipient, '')
    }
    return new Response(JSON.stringify(j), { status: r.status, headers: out })
  }
  // A BOB Gateway quote: marked, so the order opened with it can be sealed (see above)
  if (service === 'bob' && path === 'v4/get-quote' && request.method === 'GET' && r.ok) {
    const j = await r.json().catch(() => null)
    if (!j) return json(502, 'BOB Gateway returned an unreadable quote.')
    if (j.onramp && typeof j.onramp === 'object') j.merit_q = await bobQuoteMark(env, j.onramp)
    return new Response(JSON.stringify(j), { status: r.status, headers: out })
  }
  // A Relay quote with a deposit address: seal the address to the recipient Relay reports and the refund address it
  // was asked for, so a tracking link can't show a different recipient (see sealOf)
  if (service === 'relay' && path === 'quote/v2' && request.method === 'POST' && r.ok) {
    const j = await r.json().catch(() => null)
    if (!j) return json(502, 'Relay returned an unreadable quote.')
    const d = (Array.isArray(j.steps) ? j.steps : []).find((x) => x?.depositAddress)?.depositAddress
    const dep = typeof d === 'string' ? d : d?.address
    let refund = ''
    try { refund = String(JSON.parse(new TextDecoder().decode(body))?.refundTo ?? '') } catch { refund = '' }
    const rec = j.details?.recipient
    if (typeof dep === 'string' && dep && typeof rec === 'string' && rec) j.merit_seal = await sealOf(env, 'relay', dep, rec, refund)
    return new Response(JSON.stringify(j), { status: r.status, headers: out })
  }
  // A newly created Rift order: add the open tag, so the swap record can prove the order was opened through Merit
  if (service === 'rift' && path === 'order' && request.method === 'POST' && r.ok) {
    const j = await r.json().catch(() => null)
    if (j?.id) j.merit_open = await openTag(env, 'rift', String(j.id))
    return new Response(JSON.stringify(j), { status: r.status, headers: out })
  }
  // A newly opened Chainflip channel: the same tag, on the channel id Chainflip's own record carries
  if (service === 'cfbroker' && r.ok) {
    const j = await r.json().catch(() => null)
    if (!j) return json(502, 'Chainflip returned an unreadable answer.')
    const res = (Array.isArray(j) ? j[0] : j)?.result
    let chain = ''
    try { const q = JSON.parse(new TextDecoder().decode(body)); chain = String((Array.isArray(q) ? q[0] : q)?.params?.[0]?.chain || '') } catch { chain = '' }
    if (res && Number.isSafeInteger(res.issued_block) && Number.isSafeInteger(res.channel_id) && /^[A-Za-z]{2,12}$/.test(chain)) {
      res.merit_open = await openTag(env, 'chainflip', `${res.issued_block}-${chain}-${res.channel_id}`)
    }
    return new Response(JSON.stringify(j), { status: r.status, headers: out })
  }
  // Layerswap's network list is about 3 MB (logos, nodes, explorer templates and thousands of tokens). Only each
  // network's name and its tokens' symbol, contract and decimals are sent on; with ?only=, just the pair's two tokens
  // (a few hundred bytes), so the list no longer competes with the page's own scripts on a slow connection.
  if (service === 'layerswap' && path === 'api/v2/networks' && request.method === 'GET' && r.ok) {
    const j = await r.json().catch(() => null)
    if (Array.isArray(j?.data)) {
      const all = lsTrim(j.data, null)
      if (!internal) waitUntil(caches.default.put(lsFullKey, new Response(JSON.stringify({ data: all }), { headers: { 'content-type': 'application/json', 'cache-control': `public, max-age=${ttl || 600}` } })).catch(() => {}))
      return lsReply(all, lsOnly, ttl)
    }
    out.set('cache-control', 'no-store')
    return new Response(JSON.stringify({ error: { message: 'Layerswap returned an unexpected network list.' } }), { status: 502, headers: out })
  }
  const res = new Response(r.body, { status: r.status, headers: out })
  if (cacheKey && r.ok) waitUntil(caches.default.put(cacheKey, res.clone()))
  return res
}
