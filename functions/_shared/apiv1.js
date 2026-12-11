// Shared parts of Merit's public API (/api/v1): responses, limits, signed quotes and the pause switch.
import { ApiError, API_ROUTES, SLIPPAGE, FEE_MAX_BPS, FEE_ROUTES } from '../../src/lib/engine.js'
import { onRequestGet as statusGet } from '../api/status.js'
import { bobBlocked } from '../api/[[path]].js'
import { useServerFetch } from './internal.js'
import { useSnapshot } from './meta.js'

export const SITE = 'https://meritswap.com'
export const QUOTE_TTL_MS = 2 * 60_000

const CORS = {
  'access-control-allow-origin': '*',
  'access-control-allow-methods': 'GET, POST, OPTIONS',
  'access-control-allow-headers': 'content-type',
  'access-control-max-age': '86400',
}
const BASE_HEADERS = { 'content-type': 'application/json; charset=utf-8', 'x-content-type-options': 'nosniff', ...CORS }

export const ok = (body, status = 200, extra = {}) => new Response(JSON.stringify(body), { status, headers: { ...BASE_HEADERS, 'cache-control': 'no-store', ...extra } })
export const fail = (status, code, message, extra = {}) => ok({ error: { code, message, ...extra } }, status)
export const preflight = () => new Response(null, { status: 204, headers: CORS })

// Turns any thrown error into a JSON answer. Only messages written for users are shown; anything else is generic.
export function asResponse(e) {
  if (e instanceof ApiError) {
    const { status, code, message, ...rest } = e
    const extra = Object.fromEntries(Object.entries(rest).filter(([k]) => !['stack', 'name'].includes(k)))
    return fail(status, code, message, extra)
  }
  console.error('api/v1', e?.stack || e)
  return fail(500, 'internal_error', 'Something went wrong on our side. Please try again.')
}

// Every handler starts here: route modules on the server need the in-process proxy and the metadata snapshot
export function setup(env, request, waitUntil) { useServerFetch(env); useSnapshot(env, request, waitUntil) }

export const callerIp = (request) => request.headers.get('cf-connecting-ip') || 'unknown'

// Requests per minute per IP and endpoint, counted on each Cloudflare server. Enough for real use, not for scraping.
const hits = new Map()
export function overLimit(request, bucket, max) {
  const now = Date.now(), key = `${bucket}|${callerIp(request)}`
  let h = hits.get(key)
  if (!h || now - h.t > 60_000) { h = { t: now, n: 0 }; hits.set(key, h) }
  h.n++
  if (hits.size > 10_000) for (const [k, v] of hits) if (now - v.t > 60_000) hits.delete(k)
  return h.n > max
}
export const limitedResponse = () => new Response(JSON.stringify({ error: { code: 'rate_limited', message: 'Too many requests. Wait a minute and try again.', retry_after_seconds: 60 } }), { status: 429, headers: { ...BASE_HEADERS, 'cache-control': 'no-store', 'retry-after': '60' } })

// The emergency pause switch (same source as the site), plus routes this caller can't use from where they are.
export async function pauseFor(request, env) {
  let p = { paused: false, sources: [] }
  try { p = await (await statusGet({ env })).json() } catch { /* if the switch can't be read, nothing extra is paused */ }
  const sources = [...new Set([...(p.sources || []), ...(p.quiet || [])])]
  // BOB Gateway isn't offered in some regions: the same rule the site's proxy applies to the caller
  const region = bobBlocked(request.cf) ? ['bob'] : []
  return { paused: !!p.paused, sources: [...sources, ...region], region, message: p.message || '' }
}

// ---------- Signed quotes ----------
// A quote_id carries the exact swap that was priced (route, assets, amount, slippage, price, expiry) with an HMAC,
// so POST /api/v1/swaps can't be used with a different amount or a made-up price.
const enc = new TextEncoder()
const b64u = (bytes) => { let s = ''; for (const b of bytes) s += String.fromCharCode(b); return btoa(s).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '') }
const unb64u = (str) => { const b = atob(str.replace(/-/g, '+').replace(/_/g, '/') + '==='.slice((str.length + 3) % 4)); return Uint8Array.from(b, (c) => c.charCodeAt(0)) }
const secretOf = (env) => String(env.API_SECRET || env.TRACK_SECRET || env.ORDER_CANCEL_SECRET || env.NEAR_INTENTS_JWT || '').trim()
async function hmacKey(env) {
  const s = secretOf(env)
  if (!s) return null
  return crypto.subtle.importKey('raw', enc.encode(`merit-api-quote:${s}`), { name: 'HMAC', hash: 'SHA-256' }, false, ['sign', 'verify'])
}
export const canSign = (env) => !!secretOf(env)

export async function signQuote(env, payload) {
  const key = await hmacKey(env)
  if (!key) return null
  const body = b64u(enc.encode(JSON.stringify(payload)))
  const sig = new Uint8Array(await crypto.subtle.sign('HMAC', key, enc.encode(body)))
  return `${body}.${b64u(sig)}`
}

// Returns the payload, or throws an ApiError the caller can act on
export async function readQuote(env, token) {
  const t = String(token || '')
  const m = /^([A-Za-z0-9_-]{20,1200})\.([A-Za-z0-9_-]{43})$/.exec(t)
  if (!m) throw new ApiError(400, 'invalid_quote_id', 'quote_id is missing or malformed. Get one from GET /api/v1/quote.')
  const key = await hmacKey(env)
  if (!key) throw new ApiError(503, 'not_configured', 'Opening swaps through the API isn\'t available right now.')
  let valid = false
  // The signature must also be written the one canonical way (the last base64 character carries 2 unused bits)
  try { const sig = unb64u(m[2]); valid = b64u(sig) === m[2] && await crypto.subtle.verify('HMAC', key, sig, enc.encode(m[1])) } catch { valid = false }
  if (!valid) throw new ApiError(400, 'invalid_quote_id', 'quote_id isn\'t valid. Get a new one from GET /api/v1/quote.')
  let p
  try { p = JSON.parse(new TextDecoder().decode(unb64u(m[1]))) } catch { throw new ApiError(400, 'invalid_quote_id', 'quote_id isn\'t valid. Get a new one from GET /api/v1/quote.') }
  // Signed by us, but checked again in full: if the secret ever leaked, a forged quote still can't carry odd values
  const okShape = p?.v === 1 && API_ROUTES.includes(p.r) && typeof p.f === 'string' && typeof p.t === 'string'
    && typeof p.a === 'string' && /^(?:0|[1-9]\d{0,11})(?:\.\d{1,18})?$/.test(p.a)
    && Number.isInteger(p.s) && p.s >= SLIPPAGE.min && p.s <= SLIPPAGE.max
    && typeof p.o === 'string' && /^[1-9]\d{0,30}$/.test(p.o) && Number.isFinite(Number(p.x))
    // Integrator fee: absent, or a whole bps within the limit paid to one recipient on a route that can carry it
    && (p.fb === undefined ? p.fr === undefined
      : Number.isInteger(p.fb) && p.fb >= 1 && p.fb <= FEE_MAX_BPS && FEE_ROUTES.includes(p.r) && typeof p.fr === 'string' && p.fr.length >= 1 && p.fr.length <= 66)
  if (!okShape) throw new ApiError(400, 'invalid_quote_id', 'quote_id isn\'t valid. Get a new one from GET /api/v1/quote.')
  if (!(Number(p.x) > Date.now())) throw new ApiError(410, 'quote_expired', 'This quote has expired. Get a new one from GET /api/v1/quote.')
  return p
}

// Reads a small JSON body (at most 4 KB)
export async function readJson(request) {
  const len = Number(request.headers.get('content-length') || 0)
  if (len > 4096) throw new ApiError(413, 'body_too_large', 'The request body is too large.')
  // Read at most 4 KB even when no length was sent (chunked bodies)
  let text = ''
  if (request.body) {
    const reader = request.body.getReader(), dec = new TextDecoder()
    let size = 0
    for (;;) {
      const { done, value } = await reader.read()
      if (done) break
      size += value.byteLength
      if (size > 4096) { reader.cancel().catch(() => {}); throw new ApiError(413, 'body_too_large', 'The request body is too large.') }
      text += dec.decode(value, { stream: true })
    }
    text += dec.decode()
  }
  try {
    const v = JSON.parse(text)
    if (!v || typeof v !== 'object' || Array.isArray(v)) throw new Error()
    return v
  } catch { throw new ApiError(400, 'invalid_json', 'The body must be a JSON object.') }
}
