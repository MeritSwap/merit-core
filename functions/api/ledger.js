// GET /api/ledger?date=YYYY-MM-DD → Merit's public swap record for one UTC day: every completed swap with the
// transactions that prove it, so anyone (DefiLlama included) can check each one on a block explorer.
//
// Listed: swaps the route itself confirmed as completed (the same records as /api/volume) that have an input
// transaction id and that the route ties to Merit. Left out: Private swaps (Houdini) — publishing their transactions
// would link the deposit to the payout, which is what private mode exists to prevent — duplicates of the same
// on-chain swap, swaps whose route reported no transaction id, NEAR Intents swaps without Merit's referral, and Maya
// swaps (Maya carries no Merit tag, so nothing shows a third party they were made through Merit). No addresses, tracking ids or IPs are returned; the transactions themselves are public
// on their blockchains.
//
// Each swap is dated by when Merit confirmed it, valued at the USD amount the route reported, and attributed to the
// chain the user sent from (DefiLlama's chain name; "other" for a chain without one). Totals are the sum of the
// listed swaps. `final` is false while the day is still running. Swap records expire after 90 days, so a finished
// day's list is also stored without expiry (led:d:<date>) and returned for older days; with none stored, the answer
// is 410, never an empty day. Anything that keeps the day from being listed in full is an error (503), never a gap.
import { parseTrack, verifyDone, txMeta, TTL } from '../_shared/short.js'
import { CHAIN, txUrl } from '../_shared/chains.js'

const RETAIN_DAYS = 80
const READS = 8 // older records looked up per request: a read, up to two calls to the route and a write each
const TRIES = 3 // route look-ups before a record without transaction ids is left out for good
const PRIVATE = new Set(['houdini'])
const listed = (m) => !PRIVATE.has(m.s) && m.s !== 'maya' && !(m.s === 'near' && m.rf !== 1)
const cents = (n) => Math.round(n * 100) / 100
const json = (o, status = 200, max = 0) => new Response(JSON.stringify(o), { status, headers: { 'content-type': 'application/json', 'access-control-allow-origin': '*', 'cache-control': max ? `public, max-age=${max}` : 'no-store' } })

function swap(m) {
  const route = m.s || 'thorchain'
  // THORChain's explorer opens a swap by its inbound transaction from any chain
  const inUrl = route === 'thorchain' ? txUrl('THOR', m.xi) : txUrl(m.fc, m.xi)
  return {
    time: new Date(m.done).toISOString(), route,
    from: { asset: m.f || null, chain: CHAIN[m.fc] || 'other' }, to: { asset: m.t || null, chain: CHAIN[m.tc] || 'other' },
    usd: cents(Math.min(Math.max(Number(m.usd) || 0, 0), 5_000_000)),
    inTx: m.xi, ...(inUrl ? { inUrl } : {}),
    ...(m.xo ? { outTx: m.xo, ...(txUrl(m.tc, m.xo) ? { outUrl: txUrl(m.tc, m.xo) } : {}) } : {}),
  }
}

function body(date, final, swaps) {
  swaps.sort((a, b) => a.time.localeCompare(b.time) || a.inTx.localeCompare(b.inTx))
  const chains = {}
  for (const s of swaps) chains[s.from.chain] = cents((chains[s.from.chain] || 0) + s.usd)
  return { date, final, volumeUsd: cents(Object.values(chains).reduce((a, b) => a + b, 0)), count: swaps.length, chains, swaps }
}

export async function onRequestGet({ request, env, waitUntil }) {
  const url = new URL(request.url)
  const date = url.searchParams.get('date') || ''
  if (!/^\d{4}-\d{2}-\d{2}$/.test(date)) return json({ message: 'Use ?date=YYYY-MM-DD (UTC).' }, 400)
  const start = Date.parse(`${date}T00:00:00Z`), end = start + 86400e3
  if (!Number.isFinite(start) || start > Date.now()) return json({ message: 'Date is in the future.' }, 400)
  if (!env.ERRLOG) return json({ message: 'Swap records are not available right now.' }, 503)
  const ended = end <= Date.now(), ttl = ended ? 86400 : 600
  const key = new Request(`${url.origin}/__cache/ledger-v4-${date}`)
  const hit = await caches.default.match(key)
  if (hit) return json(await hit.json(), 200, ttl)

  const stored = `led:d:${date}`
  if (ended && Date.now() - end > RETAIN_DAYS * 86400e3) {
    const kept = await env.ERRLOG.get(stored, 'json').catch(() => null)
    if (kept && kept.date === date) return json(kept, 200, 86400)
    return json({ message: 'No stored list for this day, and its swap records are past the retention window.' }, 410, 3600)
  }

  const keys = []
  let cursor, complete = false
  for (let i = 0; i < 10; i++) {
    const r = await env.ERRLOG.list({ prefix: 't:', cursor })
    keys.push(...r.keys)
    if (r.list_complete) { complete = true; break }
    cursor = r.cursor
  }
  if (!complete) return json({ message: 'Too many swap records to list right now. Try again later.' }, 503)

  const swaps = [], older = []
  for (const k of keys) {
    const m = k.metadata
    if (!m || !m.done || m.dup || m.done < start || m.done >= end || !listed(m)) continue
    if (m.xi) swaps.push(swap(m))
    else if (m.xi == null || (m.xr || 0) < TRIES) older.push(k)
  }
  // Records completed before transaction ids were kept in the summary: the ids come from the record, or, for records
  // that never stored them, from the route itself; they are then kept in the summary. A failed look-up is retried on a
  // later request (the day answers 503 meanwhile); after TRIES failures the swap is left out of the record.
  let failed = older.length > READS
  await Promise.all(older.slice(0, READS).map(async (k) => {
    const rec = await env.ERRLOG.get(k.name, 'json').catch(() => null)
    if (!rec) { failed = true; return }
    let tx = rec.tx, tries = k.metadata.xr || 0
    if (!tx?.in) {
      const o = parseTrack(rec.track)
      const v = o ? await verifyDone(o, env, rec.created).catch(() => null) : null
      tx = v?.ok ? v.tx : undefined
      tries++
      if (!tx?.in && tries < TRIES) failed = true
    }
    const m = { ...k.metadata, ...txMeta(tx), ...(tx?.in ? {} : { xr: tries }) }
    await env.ERRLOG.put(k.name, JSON.stringify(tx?.in && !rec.tx ? { ...rec, tx } : rec), { metadata: m, ...(k.expiration ? { expiration: k.expiration } : { expirationTtl: TTL }) })
    if (m.xi) swaps.push(swap(m))
  }))
  if (failed) return json({ message: 'Some swap records are still being read. Try again in a minute.' }, 503)

  const out = body(date, ended, swaps)
  waitUntil?.(caches.default.put(key, json(out, 200, ttl)))
  if (ended) waitUntil?.(env.ERRLOG.put(stored, JSON.stringify(out)))
  return json(out, 200, ttl)
}
