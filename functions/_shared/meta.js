// Route metadata snapshot for the public API (see collectMeta in src/lib/engine.js).
// Fetching every route's token and chain lists takes about 30 requests, more than a quote request should spend
// (Cloudflare caps the requests one invocation can make). So the lists are kept in KV and refreshed in their own
// invocation: a request that finds them old asks /api/v1/meta-refresh to rebuild them and goes on with the copy
// it has. Only a request that finds no copy at all builds one itself.
import { collectMeta, useMetaSource } from '../../src/lib/engine.js'

const KEY = 'api:meta:v1'
const LOCK = 'api:meta:lock'
const FRESH_MS = 30 * 60_000 // refresh after 30 minutes
const RETRY_MS = 5 * 60_000 // sooner if a route's list couldn't be loaded last time
const MAX_AGE_MS = 24 * 3600_000 // older than this, it isn't used: build a new one now
const KEEP_S = 7 * 24 * 3600 // KV expiry

const enc = new TextEncoder()
const secretOf = (env) => String(env.API_SECRET || env.TRACK_SECRET || env.ORDER_CANCEL_SECRET || env.NEAR_INTENTS_JWT || '').trim()
const hex = (buf) => [...new Uint8Array(buf)].map((b) => b.toString(16).padStart(2, '0')).join('')
async function hmac(env, text) {
  const key = await crypto.subtle.importKey('raw', enc.encode(`merit-api-meta:${secretOf(env)}`), { name: 'HMAC', hash: 'SHA-256' }, false, ['sign'])
  return hex(await crypto.subtle.sign('HMAC', key, enc.encode(text)))
}

// Refresh requests carry "<time>.<hmac>", valid for one minute, so nobody else can make Merit rebuild (and spend
// the routes' request quotas) on demand
export async function refreshToken(env) {
  const t = String(Date.now())
  return `${t}.${await hmac(env, t)}`
}
export async function validRefreshToken(env, token) {
  if (!secretOf(env)) return false
  const m = /^(\d{13})\.([0-9a-f]{64})$/.exec(String(token || ''))
  if (!m || Math.abs(Date.now() - Number(m[1])) > 60_000) return false
  const want = await hmac(env, m[1])
  let diff = 0
  for (let i = 0; i < want.length; i++) diff |= want.charCodeAt(i) ^ m[2].charCodeAt(i)
  return diff === 0
}

async function read(env) {
  try { return await env.ERRLOG.get(KEY, 'json') } catch { return null }
}
// After a failed build, this server waits 30 s before trying again, so an outage at the routes can't turn every
// incoming request into dozens of upstream requests
let failedAt = 0
export async function rebuild(env) {
  if (Date.now() - failedAt < 30_000) throw new Error('Route lists are unavailable right now.')
  const prev = await read(env)
  let snap
  try { snap = await collectMeta(prev) } catch (e) { failedAt = Date.now(); throw e }
  await env.ERRLOG.put(KEY, JSON.stringify(snap), { expirationTtl: KEEP_S })
  return snap
}

// Asks for a rebuild in a separate invocation, at most once a minute across Cloudflare's servers
let askedAt = 0
async function askRefresh(env, origin, waitUntil) {
  if (!secretOf(env) || Date.now() - askedAt < 60_000) return
  askedAt = Date.now()
  const job = (async () => {
    if (await env.ERRLOG.get(LOCK)) return
    await env.ERRLOG.put(LOCK, '1', { expirationTtl: 60 })
    await fetch(`${origin}/api/v1/meta-refresh`, { method: 'POST', headers: { 'x-merit-refresh': await refreshToken(env) } })
  })().catch(() => {})
  // waitUntil belongs to the request that installed it; if that request is already over, the job just runs
  try { if (waitUntil) waitUntil(job) } catch { /* finished request */ }
}

// Called by every API handler: route modules get their lists from the snapshot. The source is installed once;
// each request updates where a refresh request would be sent from (its own waitUntil).
let current = null
async function source() {
  const { env, origin, waitUntil } = current
  const snap = await read(env)
  const age = snap ? Date.now() - Number(snap.t || 0) : Infinity
  if (!snap || age > MAX_AGE_MS || !Array.isArray(snap.pieces?.thor)) return rebuild(env)
  if (age > (snap.failed?.length ? RETRY_MS : FRESH_MS)) askRefresh(env, origin, waitUntil)
  return snap
}
export function useSnapshot(env, request, waitUntil) {
  if (!env.ERRLOG) return
  current = { env, origin: new URL(request.url).origin, waitUntil }
  useMetaSource(source)
}
