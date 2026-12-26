// Shared helpers for short tracking links + volume stats (Cloudflare Pages Functions).
// Records are kept in the ERRLOG KV:
//   t:<id>          → { track, created, done?, usd? }   (90 days; metadata: swapMeta summary, for the admin list)
//   stats:total     → { count, usd, src: {source: {count, usd}}, pairs: {"ETH>LTC": n}, since }
//   stats:d:<day>   → same structure, daily (400 days)
// No IP addresses or personal data are stored; the stored swap details are already public on-chain.

const B62 = '0123456789ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz'
// New links are 24 characters; old 16-character links keep working
export const ID_RE = /^(?:[0-9A-Za-z]{16}|[0-9A-Za-z]{24})$/
export const TTL = 90 * 86400

export const jres = (status, body, extra = {}) =>
  new Response(JSON.stringify(body), { status, headers: { 'content-type': 'application/json', 'cache-control': 'no-store', ...extra } })

// Decode tracking data and validate the basic fields (same format as decodeTrack on the client)
export function parseTrack(str) {
  if (typeof str !== 'string' || str.length < 20 || str.length > 2500 || !/^[A-Za-z0-9_-]+$/.test(str)) return null
  try {
    const b64 = str.replace(/-/g, '+').replace(/_/g, '/')
    const bin = atob(b64 + '==='.slice((b64.length + 3) % 4))
    const o = JSON.parse(new TextDecoder().decode(Uint8Array.from(bin, (c) => c.charCodeAt(0))))
    const okStr = (v, n) => typeof v === 'string' && v.length > 0 && v.length <= n
    // Deposit address (or a wallet swap's transaction id) and recipient: only the characters addresses are made of
    // (letters, digits and . _ - : for NEAR accounts and bitcoincash: addresses), so no markup can be stored
    const okAddr = (v) => okStr(v, 200) && /^[A-Za-z0-9._:-]+$/.test(v)
    // Asset ids ("BTC.BTC", "ETH.USDC-0XA0B8…", a Solana token's mint): letters, digits and . _ - # only. Records made by
    // meritswap.com always pass; this turns away hand-made ones carrying URLs or markup (seen 2026-12-20: "https://169.254.…")
    const okId = (a) => !!a && typeof a === 'object' && typeof a.id === 'string' && /^[A-Za-z0-9._#-]{1,140}$/.test(a.id)
    if (o.v !== 1 || !okAddr(o.a) || !okAddr(o.d) || !okId(o.f) || !okId(o.t)) return null
    if (o.r != null && o.r !== '' && !okAddr(o.r)) return null
    if (!['thorchain', 'near', 'relay', 'maya', 'chainflip', 'houdini', 'bob', 'layerswap', 'rift'].includes(o.s || 'thorchain')) return null
    return o
  } catch { return null }
}

// A record meritswap.com itself could never make, so it is a hand-made one: an amount that isn't a plain positive number
// ("-1e400"), or a Maya swap of CACAO or MAYA, which the site doesn't offer. Takes a record's summary (swapMeta) and is
// used to refuse new records and to keep earlier ones out of the admin list.
const PLAIN = /^\d{1,18}(\.\d{1,30})?(e-\d{1,2})?$/i
export function handMade(m) {
  if (m.n != null && m.n !== '' && (!PLAIN.test(m.n) || !(Number(m.n) > 0))) return true
  return m.s === 'maya' && [m.f, m.t].some((x) => /^(MAYA\.)?(CACAO|MAYA)$/i.test(x || ''))
}

const b62 = (h, len) => {
  let n = 0n
  for (const b of h.slice(0, len === 16 ? 12 : 18)) n = (n << 8n) | BigInt(b)
  let s = ''
  for (let i = 0; i < len; i++) { s += B62[Number(n % 62n)]; n /= 62n }
  return s
}
// Legacy short code (source + deposit address + id → SHA-256). Only used to find records made before the keyed
// codes below. It is NOT unique for THORChain wallet-free swaps (they share the vault address and have no id).
export async function idFor(o, len = 24) {
  return b62(new Uint8Array(await crypto.subtle.digest('SHA-256', new TextEncoder().encode(`${o.s || 'thorchain'}:${o.a}:${o.i || ''}`))), len)
}
// Current short code: a keyed hash (HMAC) of the swap's own details. The same swap always gets the same code,
// two swaps sharing a deposit address get different codes, and nobody without the server key can work out a
// code from public on-chain data to read someone else's tracking record.
const trackKey = (env) => env.TRACK_SECRET || env.ORDER_CANCEL_SECRET || env.NEAR_INTENTS_JWT || env.ADMIN_KEY || ''
// The fields that make a swap unique (also used to check that a stored record is this same swap)
export const swapKey = (o) => JSON.stringify([o.s || 'thorchain', o.a, o.i || '', o.m || '', String(o.n ?? ''), o.d, o.c || 0, o.w ? o.h || '' : ''])
export async function keyedId(o, env) {
  const msg = new TextEncoder().encode(swapKey(o))
  const secret = trackKey(env)
  if (!secret) return b62(new Uint8Array(await crypto.subtle.digest('SHA-256', msg)), 24)
  const k = await crypto.subtle.importKey('raw', new TextEncoder().encode(`track:${secret}`), { name: 'HMAC', hash: 'SHA-256' }, false, ['sign'])
  return b62(new Uint8Array(await crypto.subtle.sign('HMAC', k, msg)), 24)
}

// Simple per-IP per-minute limit (each Cloudflare server keeps its own counter)
const hits = new Map()
export function limited(request, max) {
  const ip = request.headers.get('cf-connecting-ip') || 'unknown', now = Date.now()
  let h = hits.get(ip)
  if (!h || now - h.t > 60_000) { h = { t: now, n: 0 }; hits.set(ip, h) }
  h.n++
  if (hits.size > 5000) for (const [k, v] of hits) if (now - v.t > 60_000) hits.delete(k)
  return h.n > max
}

// New swap records per IP per hour (counted in Cloudflare's cache per data center, plus memory as a fallback). A real
// user opens at most a few swaps an hour (deposit addresses are capped at 16 per hour); this stops one connection from
// filling the KV store and its daily write quota with made-up records.
export const RECORD_MAX = 30
const recs = new Map()
export async function recordLimited(request) {
  const ip = request.headers.get('cf-connecting-ip') || 'unknown', now = Date.now()
  const h = [...new Uint8Array(await crypto.subtle.digest('SHA-256', new TextEncoder().encode('rec|' + ip)))].slice(0, 12).map((b) => b.toString(16).padStart(2, '0')).join('')
  const key = new Request(`https://meritswap.com/__rl/rec/${h}`)
  let list = recs.get(h) || []
  try { const hit = await caches.default.match(key); if (hit) { const c = await hit.json(); if (Array.isArray(c) && c.length > list.length) list = c } } catch { /* memory only */ }
  list = list.filter((t) => now - t < 3600_000)
  if (list.length >= RECORD_MAX) return true
  list.push(now)
  recs.set(h, list)
  if (recs.size > 5000) for (const [k, v] of recs) if (!v.some((t) => now - t < 3600_000)) recs.delete(k)
  try { await caches.default.put(key, new Response(JSON.stringify(list), { headers: { 'content-type': 'application/json', 'cache-control': 'max-age=3600' } })) } catch { /* memory only */ }
  return false
}

async function getJson(urls, headers = {}) {
  for (const u of urls) {
    try {
      const r = await fetch(u, { headers: { accept: 'application/json', ...headers } })
      if (r.ok) return await r.json()
      if (r.status < 500 && r.status !== 429) return null
    } catch { /* try the next one */ }
  }
  return null
}

function oneClickAuth(key) {
  const k = (key || '').trim()
  if (!k) return {}
  return /^eyJ[\w-]*\.[\w-]+\.[\w-]+$/.test(k) ? { Authorization: `Bearer ${k}` } : { 'X-API-Key': k }
}

// Verifies with the source itself that the swap really completed. { ok, usd } or null.
// created: when the record was created on the server. A swap that happened before that doesn't count, so someone else's old
// swap can't be added to Merit's volume later with a made-up tracking record (the record is opened before the deposit; 15 min clock margin).
// Input USD value of a Relay request: legacy format in metadata, current format (2026-12-03) in route.actual|quoted
const relayUsd = (r) => Number(r?.data?.metadata?.currencyIn?.amountUsd || r?.data?.route?.actual?.origin?.inputCurrency?.amountUsd || r?.data?.route?.quoted?.origin?.inputCurrency?.amountUsd) || 0
const ts = (v) => (typeof v === 'number' ? v : Date.parse(v || '')) || 0
// Input (deposit) and output (payout) transaction ids: shown on the tracking page. Values in the wrong format are ignored.
const okTx = (v) => (typeof v === 'string' && /^(0x)?[0-9A-Za-z]{20,100}$/.test(v) ? v : undefined)
const txs = (i, o) => { const a = okTx(i), b = okTx(o); return a || b ? { ...(a ? { in: a } : {}), ...(b ? { out: b } : {}) } : undefined }
const nearStatusUrl = (o) => {
  const q = new URLSearchParams({ depositAddress: o.a })
  if (o.m) q.set('depositMemo', o.m)
  return `https://1click.chaindefuser.com/v0/status?${q}`
}
// For swap records made before the referral flag was stored: 1 if the NEAR Intents quote behind this deposit carries
// Merit's referral, 0 if it carries none (or 1Click no longer knows the deposit), null if 1Click could not be reached.
export async function nearTagged(o, env) {
  if (!o?.a) return 0
  try {
    const r = await fetch(nearStatusUrl(o), { headers: { accept: 'application/json', ...oneClickAuth(env.NEAR_INTENTS_JWT) } })
    if (r.status === 404) return 0
    if (!r.ok) return null
    const j = await r.json()
    return j?.quoteResponse?.quoteRequest?.referral === 'merit' ? 1 : 0
  } catch { return null }
}
// Affiliate field of a THORChain swap memo ("=:ASSET:DEST:LIM:AFFILIATE:FEE")
const memoAffiliate = (memo) => String(String(memo || '').split(':')[4] || '').trim().toLowerCase()
// The swap's memo names Merit's THORName; for a swap an app opened through the public API with its own fee, it names the
// app's THORName instead (thorAppMsg below proves that swap was opened here)
const thorTagged = (x, name = 'merit') => !!name && memoAffiliate(x?.metadata?.swap?.memo) === name
// What the open tag of such a swap signs: deposit address, exact amount, recipient and the registered memo
export const thorAppMsg = (o) => [o.a, o.n, o.d, o.m || ''].join('|')
// Open tag: an HMAC our server adds when an order is created through Merit (BOB Gateway, RIFT, Chainflip, and THORChain
// swaps an API app opens with its own fee), so a record can only count
// an order that was really opened here, not any order id someone found. Same server secret as the tracking codes.
export async function openTag(env, route, id) {
  const secret = trackKey(env)
  if (!secret || !id) return ''
  const k = await crypto.subtle.importKey('raw', new TextEncoder().encode(`open:${secret}`), { name: 'HMAC', hash: 'SHA-256' }, false, ['sign'])
  const sig = new Uint8Array(await crypto.subtle.sign('HMAC', k, new TextEncoder().encode(`${route}|${id}`)))
  return btoa(String.fromCharCode(...sig.slice(0, 18))).replace(/\+/g, '-').replace(/\//g, '_')
}
async function openTagOk(env, route, id, tag) {
  const want = await openTag(env, route, id)
  if (!want || typeof tag !== 'string' || tag.length !== want.length) return false
  let d = 0
  for (let i = 0; i < want.length; i++) d |= want.charCodeAt(i) ^ tag.charCodeAt(i)
  return d === 0
}
// Seal: an HMAC the proxy adds when a route opens a deposit address (Relay, BOB Gateway), binding the deposit address
// to the recipient (and refund address) the route itself reported. A tracking link opened in another browser is only
// shown as payable if its seal matches the addresses it shows (POST /api/seal), so a link whose recipient was changed
// to look like the reader's own address is refused. Addresses are compared in one canonical form: EVM and bech32
// addresses are case-insensitive, every other format (base58 etc.) is compared exactly.
export const SEAL_ROUTES = ['relay', 'bob']
export function canonAddr(a) {
  const s = String(a ?? '').trim()
  if (/^0x[0-9a-f]{40}$/i.test(s)) return s.toLowerCase()
  if (/^[a-z]{1,15}1[02-9ac-hj-np-z]{6,}$/i.test(s) && (s === s.toLowerCase() || s === s.toUpperCase())) return s.toLowerCase()
  return s
}
const b64tag = (sig) => btoa(String.fromCharCode(...sig.slice(0, 18))).replace(/\+/g, '-').replace(/\//g, '_')
async function hmacTag(env, label, msg) {
  const secret = trackKey(env)
  if (!secret) return ''
  const k = await crypto.subtle.importKey('raw', new TextEncoder().encode(`${label}:${secret}`), { name: 'HMAC', hash: 'SHA-256' }, false, ['sign'])
  return b64tag(new Uint8Array(await crypto.subtle.sign('HMAC', k, new TextEncoder().encode(msg))))
}
const sameTag = (want, tag) => {
  if (!want || typeof tag !== 'string' || tag.length !== want.length) return false
  let d = 0
  for (let i = 0; i < want.length; i++) d |= want.charCodeAt(i) ^ tag.charCodeAt(i)
  return d === 0
}
// BOB Gateway's refund address sits inside its signed quote data, which Merit can't read: its seal covers the
// deposit address and the recipient only
const sealMsg = (route, address, dest, refund) => `${route}|${canonAddr(address)}|${canonAddr(dest)}|${route === 'bob' ? '' : canonAddr(refund)}`
export async function sealOf(env, route, address, dest, refund) {
  if (!SEAL_ROUTES.includes(route) || !address || !dest) return ''
  return hmacTag(env, 'seal', sealMsg(route, address, dest, refund))
}
export async function sealOk(env, route, address, dest, refund, tag) {
  if (!SEAL_ROUTES.includes(route) || !address || !dest) return false
  return sameTag(await hmacTag(env, 'seal', sealMsg(route, address, dest, refund)), tag)
}
// BOB Gateway quote mark: the proxy marks each quote BOB returns, so an order is only sealed when it is opened with a
// quote BOB really gave (its recipient is then BOB's own, not one typed into the request)
export const bobQuoteMark = (env, onramp) => hmacTag(env, 'bobq', JSON.stringify(onramp))
export async function bobQuoteOk(env, onramp, tag) { return sameTag(await bobQuoteMark(env, onramp), tag) }

export async function verifyDone(o, env, created = 0) {
  const s = o.s || 'thorchain', floor = created ? created - 15 * 60_000 : 0, since = Math.max(Number(o.c) || 0, floor)
  const fresh = (t) => !floor || !t || t >= floor
  if (s === 'near') {
    if (o.k === 'limit' && o.i) {
      const j = await getJson([`https://1click.chaindefuser.com/v0/orders/${encodeURIComponent(o.i)}`], oneClickAuth(env.NEAR_INTENTS_JWT))
      const a = j?.data?.attributes
      return a?.fillStatus === 'FILLED' ? { ok: true, usd: 0, ref: `nearlimit:${o.i}` } : null
    }
    const j = await getJson([nearStatusUrl(o)], oneClickAuth(env.NEAR_INTENTS_JWT))
    // Not counted if the quote wasn't opened by Merit (every quote the site opens carries this referral) or finished before the record
    const ref = j?.quoteResponse?.quoteRequest?.referral
    if (ref !== 'merit') return null
    if (!fresh(ts(j?.updatedAt))) return null
    const sd = j?.swapDetails || {}
    // rf: the quote carries Merit's referral, so the swap can be checked in the NEAR Intents explorer (/api/volume?source=near)
    return j?.status === 'SUCCESS' ? { ok: true, usd: Number(sd.amountInUsd) || 0, ref: `near:${canonAddr(j?.quoteResponse?.quote?.depositAddress || o.a)}:${o.m || ''}`, tx: txs(sd.originChainTxHashes?.[0]?.hash, sd.destinationChainTxHashes?.[0]?.hash), at: ts(j.updatedAt), rf: 1 } : null
  }
  // Any token (Relay swap with a wallet): no deposit address, queried by the Relay request id
  // In Relay's transaction record the hash field is "txHash" (legacy format "hash")
  const rtx = (t) => t?.txHash || t?.hash
  if (s === 'relay' && o.k === 'token') {
    if (!/^0x[0-9a-fA-F]{64}$/.test(o.i || '')) return null
    const rk = (env.RELAY_API_KEY || '').trim()
    const j = await getJson([`https://api.relay.link/requests/v3?id=${o.i}`], { 'user-agent': 'meritswap.com (+https://meritswap.com)', ...(rk ? { 'x-api-key': rk } : {}) })
    // Security: only the record with the requested id counts
    const r = (j?.requests || []).find((x) => String(x.id).toLowerCase() === o.i.toLowerCase())
    if (!r || !fresh(ts(r.createdAt))) return null
    if (r.referrer !== 'meritswap.com') return null
    return r.status === 'success' ? { ok: true, usd: relayUsd(r), ref: `relay:${r.id || o.i}`, tx: txs(rtx(r.data?.inTxs?.[0]), rtx(r.data?.outTxs?.[0])), at: ts(r.updatedAt) } : null
  }
  if (s === 'relay') {
    // Relay rejects keyless requests from Cloudflare: the key is added as in the proxy
    const rk = (env.RELAY_API_KEY || '').trim()
    const j = await getJson([`https://api.relay.link/requests/v3?depositAddress=${encodeURIComponent(o.a)}`], { 'user-agent': 'meritswap.com (+https://meritswap.com)', ...(rk ? { 'x-api-key': rk } : {}) })
    // Security: if Relay ignores the filter, someone else's swap must not count as this swap
    const r = (j?.requests || []).find((x) => !x.depositAddress || String(x.depositAddress).toLowerCase() === String(o.a).toLowerCase())
    if (!fresh(ts(r?.createdAt))) return null
    // Merit's Relay quotes carry the referrer "meritswap.com": another app's request with a reused address doesn't count
    if (r?.referrer !== 'meritswap.com') return null
    return r?.status === 'success' ? { ok: true, usd: relayUsd(r), ref: `relay:${r.id || o.a}`, tx: txs(rtx(r.data?.inTxs?.[0]), rtx(r.data?.outTxs?.[0])), at: ts(r.updatedAt) } : null
  }
  if (s === 'thorchain' || s === 'maya') {
    const bases = s === 'maya' ? ['https://midgard.mayachain.info/v2/'] : ['https://gateway.liquify.com/chain/thorchain_midgard/v2/', 'https://midgard.thorchain.network/v2/']
    const j = await getJson(bases.map((b) => `${b}actions?address=${encodeURIComponent(o.d)}&type=swap&limit=10`))
    // The swap must be this record's own deposit: same asset and the same amount (wallet-free deposits carry a unique
    // reference in the last digits), not just any swap that paid the recipient address
    // Maya counts its own coin in 1e10 units, everything else in 1e8
    const unit = s === 'maya' && o.f.id === 'MAYA.CACAO' ? 1e10 : 1e8
    const want = Math.round(Number(o.n) * unit)
    const tagName = s === 'thorchain' && o.x && await openTagOk(env, 'thorchain', thorAppMsg(o), o.x) ? memoAffiliate(o.m) : 'merit'
    // The swap's memo must also name Merit's THORName / MAYAName as affiliate, so a swap someone else made to the same
    // address for the same amount can't be claimed as Merit's (swaps whose memo had no room for the tag aren't counted)
    const a = want > 0 && (j?.actions || []).find((x) => x.status === 'success' && Number(x.date) / 1e6 >= since - 60_000 &&
      thorTagged(x, tagName) &&
      x.in?.some((i) => i.coins?.some((c) => c.asset === o.f.id && Math.abs(Number(c.amount) - want) <= Math.max(2, want * 0.0005))))
    if (!a) return null
    const usd = Number(a.metadata?.swap?.inPriceUSD) * Number(a.in?.[0]?.coins?.[0]?.amount || 0) / unit
    const tx = a.in?.[0]?.txID
    const pay = a.out?.find((x) => !x.affiliate && x.txID && !/^0+$/.test(x.txID))
    // Delivery time: swap block time + number of blocks until the payout was seen × ~6 s
    const hIn = Number(a.height), hOut = Number(pay?.height)
    const at = pay && hOut >= hIn ? Math.round(Number(a.date) / 1e6 + (hOut - hIn) * 6000) : 0
    return { ok: true, usd: Number.isFinite(usd) ? usd : 0, ref: tx ? `${s}:${tx}` : undefined, tx: txs(tx, pay?.txID), at, ...(s === 'maya' ? { rf: 1 } : {}) }
  }
  if (s === 'houdini' && o.i) {
    const key = (env.HOUDINI_API_KEY || '').trim(), secret = (env.HOUDINI_API_SECRET || '').trim()
    if (!key || !secret) return null
    const j = await getJson([`https://api-partner.houdiniswap.com/v2/orders/${encodeURIComponent(o.i)}`], { authorization: `${key}:${secret}` })
    // The id as Houdini writes it, so one order can't be counted twice under another spelling
    return j?.displayStatus === 'SWAP_COMPLETED' && fresh(ts(j.created || j.createdAt)) ? { ok: true, usd: Number(j.inAmountUsd) || 0, ref: `houdini:${j.houdiniId || o.i}`, tx: txs(j.inTxHash || j.depositTxHash, j.outTxHash || j.payoutTxHash) } : null
  }
  if (s === 'bob' && o.i) {
    if (!(await openTagOk(env, 'bob', o.i, o.x))) return null
    const k = (env.BOB_API_KEY || '').trim()
    const j = await getJson([`https://gateway-api-mainnet.gobob.xyz/v4/get-order/${encodeURIComponent(o.i)}`], { 'user-agent': 'meritswap.com (+https://meritswap.com)', ...(k ? { authorization: `Bearer ${k}` } : {}) })
    const got = (j?.status?.success?.received_tokens || j?.status?.success?.receivedTokens || [])[0]
    return j?.status?.success ? { ok: true, usd: Number(j.srcInfo?.usd) || 0, ref: `bob:${o.i}`, tx: txs(j.srcInfo?.txHash, got?.txHash) } : null
  }
  if (s === 'layerswap' && /^[0-9a-f-]{36}$/i.test(o.i || '')) {
    const k = (env.LAYERSWAP_API_KEY || '').trim()
    if (!k) return null
    const j = await getJson([`https://api.layerswap.io/api/v2/swaps/${o.i}?exclude_deposit_actions=true`], { 'X-LS-APIKEY': k })
    const sw = j?.data?.swap
    if (sw?.status !== 'completed') return null
    // Layerswap's own record of this swap: opened through MeritSwap (its reference), not before this record, and paid
    // to this record's recipient. Its id is used as Layerswap writes it: the same id typed in capitals is the same swap.
    if (String(sw.id).toLowerCase() !== o.i.toLowerCase() || !/^meritswap(-|$)/.test(sw.metadata?.reference_id || '')) return null
    if (!fresh(ts(sw.created_date)) || canonAddr(sw.destination_address) !== canonAddr(o.d)) return null
    const inp = (sw.transactions || []).find((t) => t.type === 'input'), out = (sw.transactions || []).find((t) => t.type === 'output')
    return { ok: true, usd: Number(inp?.amount_in_usd) || 0, ref: `layerswap:${sw.id}`, tx: txs(inp?.transaction_hash, out?.transaction_hash), at: ts(out?.timestamp) }
  }
  if (s === 'rift' && /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(o.i || '')) {
    if (!(await openTagOk(env, 'rift', o.i, o.x))) return null
    const k = (env.RIFT_API_KEY || '').trim()
    if (!k) return null
    const j = await getJson([`https://api.rift.trade/order/${o.i}`], { 'x-api-key': k })
    // Security: Rift's own record of this order, paid into this record's deposit address
    if (j?.id !== o.i || j.status !== 'delivered' || String(j.deposit_address || '').toLowerCase() !== String(o.a || '').toLowerCase()) return null
    // Opened under Merit's key (Rift names the key's integrator "meritswap"); a fee can only be an API app's own, at most 1%
    if (j.integrator_id !== 'meritswap' || Number(j.integrator_fee_bps || 0) > 100) return null
    return { ok: true, usd: await riftUsd(j, k), ref: `rift:${o.i}`, tx: txs(j.deposit_tx, j.payout_tx) }
  }
  if (s === 'chainflip' && /^\d{1,12}-[A-Za-z]{2,12}-\d{1,12}$/.test(o.i || '')) {
    if (!(await openTagOk(env, 'chainflip', o.i, o.x))) return null
    const j = await getJson([`https://chainflip-swap.chainflip.io/v2/swaps/${o.i}`])
    // Security: Chainflip's own record of this channel, paid out to this record's recipient
    const low = (v) => String(v || '').toLowerCase()
    if (j?.state !== 'COMPLETED' || !j.swapEgress || j.depositChannel?.id !== o.i || low(j.depositChannel.depositAddress) !== low(o.a) || low(j.destAddress) !== low(o.d)) return null
    const at = Number(j.swapEgress.witnessedAt) || 0
    if (!fresh(at)) return null
    return { ok: true, usd: chainflipUsd(j), ref: `chainflip:${o.i}`, tx: txs(j.deposit?.txRef, j.swapEgress.txRef), at }
  }
  return null // not counted if it can't be verified
}

// USD value of a completed Chainflip swap: every swap goes through USDC, so its USDC leg is the value. Only the part that
// was really swapped counts (a partly refunded deposit is not counted in full).
function chainflipUsd(j) {
  const v = j.srcAsset === 'USDC' ? j.swap?.swappedInputAmount : j.destAsset === 'USDC' ? j.swap?.swappedOutputAmount : j.swap?.swappedIntermediateAmount
  return /^\d{1,20}$/.test(String(v ?? '')) ? Number(v) / 1e6 : 0
}

// USD value of a delivered Rift order (Rift doesn't report one). Read from Rift's own record, never from the tracking
// data: a stablecoin side gives it directly; otherwise Rift prices the deposit amount into USDC on Ethereum.
const STABLE = /\.(usdc|usdt|dai|usdg|usdc\.e)$/
async function riftUsd(j, key) {
  const from = String(j.from || '').toLowerCase(), to = String(j.to || '').toLowerCase()
  const inAmt = Number(j.amount_in), outAmt = Number(j.amount_out)
  if (STABLE.test(from) && inAmt > 0) return inAmt
  if (STABLE.test(to) && outAmt > 0) return outAmt
  if (!from || !(inAmt > 0)) return 0
  try {
    const r = await fetch('https://api.rift.trade/quote', {
      method: 'POST', headers: { 'content-type': 'application/json', accept: 'application/json', 'x-api-key': key },
      body: JSON.stringify({ from, to: 'ethereum.usdc', amount_in: String(j.amount_in), quote_mode: 'fast' }),
    })
    const q = r.ok ? await r.json() : null
    const v = Number(q?.estimated_amount_out)
    return v > 0 ? v : 0
  } catch { return 0 }
}

function bump(st, o, usd) {
  st = st || { count: 0, usd: 0, src: {}, pairs: {}, since: Date.now() }
  const s = o.s || 'thorchain', pair = `${o.f.symbol || o.f.id}>${o.t.symbol || o.t.id}`.slice(0, 40)
  st.count++; st.usd += usd
  st.src[s] = { count: (st.src[s]?.count || 0) + 1, usd: (st.src[s]?.usd || 0) + usd }
  st.pairs[pair] = (st.pairs[pair] || 0) + 1
  return st
}

// Small summary of the record for the admin list (KV metadata, max 1 KB): no need to read every record one by one when listing
export function swapMeta(o, extra = {}) {
  const cut = (v, n) => (v == null ? undefined : String(v).slice(0, n))
  return {
    s: o.s || 'thorchain', k: o.k || undefined,
    f: cut(o.f?.symbol || o.f?.id, 16), fc: cut(o.f?.chain, 8), t: cut(o.t?.symbol || o.t?.id, 16), tc: cut(o.t?.chain, 8),
    n: cut(o.n, 32), o: cut(o.o, 32), u: Number(o.u) || 0, e: Number(o.e) || 0, d: cut(o.d, 100), w: o.w ? 1 : undefined, ...extra,
  }
}

// Swap completed: mark the record (once) and add it to the volume.
// ref: unique on-chain id (input transaction, order no.). A second tracking record tied to the same real swap
// is marked as a "duplicate" and not counted in volume (so the list and stats don't get inflated).
// at: the real delivery time reported by the route (0 if none). live: completion was seen on the tracking page as it happened.
// Duration (created → delivery) is stored only if reliable: the route's time if it has one; otherwise, if seen live and plausible
// (≤ 3 hours), the current time; otherwise left empty. Without this, a swap noticed late would look like it took hours.
export const LATE_MS = 3 * 3600e3
export function deliveredAt(created, at, live, now = Date.now()) {
  if (at && (!created || at >= created - 15 * 60_000) && at <= now + 5 * 60_000) return { t: Math.min(at, now), real: true }
  if (live && created && now - created <= LATE_MS) return { t: now, real: false }
  return null
}
// Transaction ids in the record's metadata, so the public swap record (/api/ledger) can list them without reading
// every record: xi input, xo payout; '' when the route reported none (so the record isn't looked up again)
export const txMeta = (tx) => ({ xi: String(tx?.in || '').slice(0, 100), xo: String(tx?.out || '').slice(0, 100) })
// extra: small flags kept on the record and in its metadata (rf: Merit's NEAR Intents referral or MAYAName tag confirmed)
export async function markDone(kv, key, rec, o, usd, ref, tx, at = 0, live = false, extra = {}) {
  const done = Date.now()
  const del = deliveredAt(rec.created, at, live, done)
  const rk = ref ? `c:${String(ref).slice(0, 200)}` : null
  const owner = rk ? await kv.get(rk) : null
  const dup = !!(owner && owner !== key)
  await kv.put(key, JSON.stringify({ ...rec, done, usd, ...extra, ...(del ? { at: del.t } : {}), ...(tx ? { tx } : {}), ...(dup ? { dup: owner.slice(2) } : {}) }), { expirationTtl: TTL, metadata: swapMeta(o, { created: rec.created, done, usd, ...extra, ...txMeta(tx), ...(del ? { at: del.t } : {}), ...(dup ? { dup: 1 } : {}) }) })
  if (dup) return false
  if (owner === key) return true // this record was already counted
  if (rk && !owner) await kv.put(rk, key, { expirationTtl: 400 * 86400 })
  await addStats(kv, o, usd)
  await addPublic(kv, o, usd, rec.created, done, del).catch(() => {})
  return true
}

// Takes back a completed record that should never have been counted: it leaves the totals, its day and the public list.
// The on-chain id stays claimed, so the same swap can't be counted again under another record.
export const wronglyCounted = (m) => !!m?.done && !m.dup && m.s === 'maya' && m.rf !== 1
// Names of the completed records that must not count: the ones above, and later records of a Layerswap or Houdini swap
// that was already counted (same deposit and payout transactions). The first record stays.
export function badRecords(keys) {
  const bad = new Set(), first = new Map()
  for (const { name, metadata: m } of [...keys].sort((a, b) => (a.metadata?.done || 0) - (b.metadata?.done || 0))) {
    if (!m?.done || m.dup) continue
    if (wronglyCounted(m)) { bad.add(name); continue }
    if ((m.s !== 'layerswap' && m.s !== 'houdini') || !m.xi || !m.xo) continue
    const tx = `${m.s}|${m.xi}|${m.xo}`.toLowerCase()
    if (first.has(tx)) bad.add(name)
    else first.set(tx, name)
  }
  return bad
}
const voided = new Set()
export async function voidDone(kv, key) {
  if (voided.has(key) || await kv.get(`void:${key}`)) return false
  voided.add(key)
  const rec = await kv.get(key, 'json')
  const o = rec?.done && !rec.dup && parseTrack(rec.track)
  if (!o) return false
  await kv.put(`void:${key}`, '1', { expirationTtl: TTL })
  const { done, usd: raw, at, tx, rf, ...rest } = rec
  const usd = Number(raw) || 0, day = new Date(done).toISOString().slice(0, 10)
  await kv.put(key, JSON.stringify({ ...rest, void: done }), { expirationTtl: TTL, metadata: swapMeta(o, { created: rec.created, void: 1 }) })
  const [tot, d, list] = await Promise.all([kv.get('stats:total', 'json'), kv.get(`stats:d:${day}`, 'json'), kv.get('pub:recent', 'json')])
  const s = o.s || 'thorchain', name = (a) => String(a?.symbol || a?.id || '').slice(0, 16)
  const i = (list || []).findIndex((x) => x.s === s && x.f === name(o.f) && x.to === name(o.t) && x.usd === Math.round(usd) && Math.abs(x.t - (at || done)) < 1000)
  await Promise.all([
    tot && kv.put('stats:total', JSON.stringify(unbump(tot, o, usd))),
    d && kv.put(`stats:d:${day}`, JSON.stringify(unbump(d, o, usd)), { expirationTtl: 400 * 86400 }),
    i >= 0 && kv.put('pub:recent', JSON.stringify(list.filter((_, n) => n !== i))),
  ])
  return true
}
function unbump(st, o, usd) {
  const s = o.s || 'thorchain', pair = `${o.f.symbol || o.f.id}>${o.t.symbol || o.t.id}`.slice(0, 40)
  st.count = Math.max(0, st.count - 1); st.usd = Math.max(0, st.usd - usd)
  if (st.src?.[s]) { st.src[s].count--; st.src[s].usd = Math.max(0, st.src[s].usd - usd); if (st.src[s].count <= 0) delete st.src[s] }
  if (st.pairs?.[pair]) { st.pairs[pair]--; if (st.pairs[pair] <= 0) delete st.pairs[pair] }
  return st
}

// Public "recent swaps" list (/transactions): no addresses, transaction ids or IPs. Only route, pair, approximate amount, duration.
export async function addPublic(kv, o, usd, created, done, del) {
  const list = (await kv.get('pub:recent', 'json')) || []
  const cut = (v, n) => String(v || '').slice(0, n)
  // A swap counted late (found by the sweep) is placed at its real delivery time, not "just now"
  list.unshift({
    t: del?.real ? del.t : done, s: o.s || 'thorchain',
    f: cut(o.f?.symbol || o.f?.id, 16), fc: cut(o.f?.chain, 8), to: cut(o.t?.symbol || o.t?.id, 16), tc: cut(o.t?.chain, 8),
    usd: Math.round(Number(usd) || 0), secs: created && del ? Math.max(0, Math.round((del.t - created) / 1000)) : null, ...(del?.real ? { a: 1 } : {}),
  })
  list.sort((a, b) => (b.t || 0) - (a.t || 0))
  await kv.put('pub:recent', JSON.stringify(list.slice(0, 60)))
}

export async function addStats(kv, o, usd) {
  const day = new Date().toISOString().slice(0, 10)
  const [tot, d] = await Promise.all([kv.get('stats:total', 'json'), kv.get(`stats:d:${day}`, 'json')])
  await Promise.all([
    kv.put('stats:total', JSON.stringify(bump(tot, o, usd))),
    kv.put(`stats:d:${day}`, JSON.stringify(bump(d, o, usd)), { expirationTtl: 400 * 86400 }),
  ])
}

// Server-side sweep: unfinished swaps from the last 3 days are checked with their source, so a swap is counted
// even if the user closed the page or the deposit window expired before their transaction confirmed.
// Runs at most every 20 min per instance (KV list quota); each run checks the least recently checked records first.
let lastSweep = 0
const checkedAt = new Map()
export async function sweepPending(env, { force = false, max = 25, keys = null } = {}) {
  const now = Date.now()
  if (!env?.ERRLOG || (!force && now - lastSweep < 20 * 60_000)) return []
  lastSweep = now
  if (!keys) {
    keys = []
    let cursor
    for (let i = 0; i < 10; i++) {
      const r = await env.ERRLOG.list({ prefix: 't:', cursor })
      keys.push(...r.keys)
      if (r.list_complete) break
      cursor = r.cursor
    }
  }
  if (checkedAt.size > 5000) checkedAt.clear()
  const pend = keys.filter((k) => k.metadata && !k.metadata.done && !k.metadata.void && now - (k.metadata.created || 0) < 3 * 86400e3)
    .sort((a, b) => (checkedAt.get(a.name) || 0) - (checkedAt.get(b.name) || 0) || (b.metadata.created || 0) - (a.metadata.created || 0))
    .slice(0, max)
  const out = []
  await Promise.all(pend.map(async (k) => {
    checkedAt.set(k.name, now)
    try {
      const rec = await env.ERRLOG.get(k.name, 'json')
      const o = rec && !rec.done && !rec.void && parseTrack(rec.track)
      if (!o) return
      const v = await verifyDone(o, env, rec.created)
      if (!v?.ok) return
      const usd = Math.min(Math.max(v.usd > 0 ? v.usd : 0, 0), 5_000_000) // route-reported value only
      const counted = await markDone(env.ERRLOG, k.name, rec, o, usd, v.ref, v.tx, v.at, false, v.rf != null ? { rf: v.rf } : {})
      const del = deliveredAt(rec.created, v.at, false)
      out.push({ id: k.name.slice(2), done: Date.now(), usd, ...(del ? { at: del.t } : {}), ...(counted ? {} : { dup: 1 }) })
    } catch { /* checked again on a later run */ }
  }))
  return out
}
