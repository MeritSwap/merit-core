// GET /api/volume?date=YYYY-MM-DD[&source=near] → completed volume for one UTC day, split by source chain (public, for DefiLlama).
// Only swaps verified as completed with their own route are counted (the same records as /analytics);
// duplicates of the same on-chain swap are left out. No addresses, transaction ids or IPs are returned.
// Chain keys are DefiLlama's chain names; volume is attributed to the chain the user sent from. A chain with no
// DefiLlama name here is reported as "other", so a consumer can refuse the day instead of dropping that volume.
// `sources` splits the day by route; ?source=<route> returns that route alone. source=near holds only NEAR Intents swaps
// whose quote carries the "merit" referral, so each one can be checked in the NEAR Intents explorer; completed NEAR
// swaps without it are reported as "nearuntagged". `final` is false while the day is still running.
// Days that have ended are cached for a day, today for 10 minutes (protects the KV list quota).
// Swap records expire after 90 days, so a finished day's totals are also stored without expiry (vol:d:<date>). For days
// older than the record window the stored totals are returned; if none were stored, the endpoint answers 410 instead of
// a zero, so a rerun or backfill never replaces a real total with an empty day. Anything that keeps the day from being
// totalled in full (no storage binding, an incomplete record list) is an error, never a zero.
import { parseTrack, nearTagged, TTL } from '../_shared/short.js'

const CHAIN = {
  BTC: 'bitcoin', ETH: 'ethereum', BSC: 'bsc', AVAX: 'avax', BASE: 'base', ARB: 'arbitrum', SOL: 'solana', TRON: 'tron',
  LTC: 'litecoin', DOGE: 'doge', BCH: 'bitcoincash', ZEC: 'zcash', XMR: 'monero', XRP: 'ripple', GAIA: 'cosmos',
  THOR: 'thorchain', DASH: 'dash', ADA: 'cardano', HOOD: 'robinhood', HYPE: 'hyperliquid', MAYA: 'mayachain',
  POL: 'polygon', OP: 'optimism', MON: 'monad', UNI: 'unichain', SONIC: 'sonic', BERA: 'berachain', LINEA: 'linea',
  ZKS: 'era', MEGA: 'megaeth', SCR: 'scroll', MNT: 'mantle', CELO: 'celo', CRO: 'cronos', WLD: 'wc', ABS: 'abstract',
  INK: 'ink', KAT: 'katana', SONE: 'soneium', XPL: 'plasma', ARC: 'arc', ELYS: 'elysium', FLOW: 'flow',
}
const RETAIN_DAYS = 80 // swap records live 90 days from creation; days older than this may have lost some of them
const CHECKS = 10 // older NEAR records re-checked per request (each takes a read, a 1Click call and a write)
const cents = (n) => Math.round(n * 100) / 100
const json = (o, status = 200, max = 0) => new Response(JSON.stringify(o), { status, headers: { 'content-type': 'application/json', 'access-control-allow-origin': '*', 'cache-control': max ? `public, max-age=${max}` : 'no-store' } })

// One route's (or the whole day's) total: the total is the sum of the rounded chain values, so they always add up
function tally(rows) {
  const chains = {}
  for (const r of rows) chains[r.chain] = (chains[r.chain] || 0) + r.usd
  for (const c in chains) chains[c] = cents(chains[c])
  return { volumeUsd: cents(Object.values(chains).reduce((a, b) => a + b, 0)), swaps: rows.length, chains }
}

function pick(body, source) {
  if (!source) return body
  const s = body.sources?.[source] || { volumeUsd: 0, swaps: 0, chains: {} }
  return { date: body.date, final: body.final, source, ...s }
}

export async function onRequestGet({ request, env, waitUntil }) {
  const url = new URL(request.url)
  const date = url.searchParams.get('date') || ''
  const source = url.searchParams.get('source') || ''
  if (!/^\d{4}-\d{2}-\d{2}$/.test(date)) return json({ message: 'Use ?date=YYYY-MM-DD (UTC).' }, 400)
  if (source && !/^[a-z]{2,20}$/.test(source)) return json({ message: 'Unknown source.' }, 400)
  const start = Date.parse(`${date}T00:00:00Z`), end = start + 86400e3
  if (!Number.isFinite(start) || start > Date.now()) return json({ message: 'Date is in the future.' }, 400)
  if (!env.ERRLOG) return json({ message: 'Swap records are not available right now.' }, 503)
  const ended = end <= Date.now(), ttl = ended ? 86400 : 600
  const key = new Request(`${url.origin}/__cache/volume-v4-${date}`)
  const hit = await caches.default.match(key)
  if (hit) return json(pick(await hit.json(), source), 200, ttl)

  const stored = `vol:d:${date}`
  if (ended && Date.now() - end > RETAIN_DAYS * 86400e3) {
    const kept = await env.ERRLOG.get(stored, 'json').catch(() => null)
    if (kept && kept.date === date && (!source || kept.sources)) return json(pick(kept, source), 200, 86400)
    return json({ message: 'No stored total for this day, and its swap records are past the retention window.' }, 410, 3600)
  }

  const keys = []
  let cursor, complete = false
  for (let i = 0; i < 10; i++) {
    const r = await env.ERRLOG.list({ prefix: 't:', cursor })
    keys.push(...r.keys)
    if (r.list_complete) { complete = true; break }
    cursor = r.cursor
  }
  // A partial list would undercount the day: fail instead of answering with a smaller total
  if (!complete) return json({ message: 'Too many swap records to total right now. Try again later.' }, 503)

  // Only the USD value the route itself reported (m.u comes from the browser and is never counted)
  const row = (m) => ({
    usd: Math.min(Math.max(Number(m.usd) || 0, 0), 5_000_000), chain: CHAIN[m.fc] || 'other',
    source: m.s === 'near' && m.rf !== 1 ? 'nearuntagged' : m.s || 'thorchain',
  })
  const rows = [], unchecked = []
  for (const k of keys) {
    const m = k.metadata
    if (!m || !m.done || m.dup || m.done < start || m.done >= end) continue
    // NEAR records finished before the referral flag was stored are checked with 1Click once, and the flag is kept
    if (m.s === 'near' && m.k !== 'limit' && m.rf == null) unchecked.push(k)
    else rows.push(row(m))
  }
  let failed = unchecked.length > CHECKS
  await Promise.all(unchecked.slice(0, CHECKS).map(async (k) => {
    const rec = await env.ERRLOG.get(k.name, 'json').catch(() => null)
    if (!rec) { failed = true; return }
    const o = parseTrack(rec.track)
    const rf = o ? await nearTagged(o, env) : 0
    if (rf == null) { failed = true; return }
    const m = { ...k.metadata, rf }
    await env.ERRLOG.put(k.name, JSON.stringify({ ...rec, rf }), { metadata: m, ...(k.expiration ? { expiration: k.expiration } : { expirationTtl: TTL }) })
    rows.push(row(m))
  }))
  // A record that could not be checked yet would move volume between sources: fail so the day is asked again
  if (failed) return json({ message: 'Some swap records are still being checked. Try again in a minute.' }, 503)
  const sources = {}
  for (const s of [...new Set(rows.map((r) => r.source))].sort()) sources[s] = tally(rows.filter((r) => r.source === s))
  const body = { date, final: ended, ...tally(rows), sources }
  waitUntil?.(caches.default.put(key, json(body, 200, ttl)))
  // A finished day inside the record window: keep its totals for good (refreshed each time they are recomputed)
  if (ended) waitUntil?.(env.ERRLOG.put(stored, JSON.stringify(body)))
  return json(pick(body, source), 200, ttl)
}
