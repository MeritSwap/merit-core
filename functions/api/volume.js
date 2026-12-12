// GET /api/volume?date=YYYY-MM-DD → completed volume for one UTC day, split by source chain (public, for DefiLlama).
// Only swaps verified as completed with their own route are counted (the same records as /analytics);
// duplicates of the same on-chain swap are left out. No addresses, transaction ids or IPs are returned.
// Chain keys are DefiLlama's chain names; volume is attributed to the chain the user sent from.
// Days that have ended are cached for a day, today for 10 minutes (protects the KV list quota).
// Swap records expire after 90 days, so a finished day's total is also stored without expiry (vol:d:<date>). For days
// older than the record window the stored total is returned; if none was stored, the endpoint answers 410 instead of a
// zero, so a rerun or backfill never replaces a real total with an empty day.
const CHAIN = {
  BTC: 'bitcoin', ETH: 'ethereum', BSC: 'bsc', AVAX: 'avax', BASE: 'base', ARB: 'arbitrum', SOL: 'solana', TRON: 'tron',
  LTC: 'litecoin', DOGE: 'doge', BCH: 'bitcoincash', ZEC: 'zcash', XMR: 'monero', XRP: 'ripple', GAIA: 'cosmos',
  THOR: 'thorchain', DASH: 'dash', ADA: 'cardano', HOOD: 'robinhood', HYPE: 'hyperliquid', MAYA: 'mayachain',
}
const RETAIN_DAYS = 80 // swap records live 90 days from creation; days older than this may have lost some of them
const json = (o, status = 200, max = 0) => new Response(JSON.stringify(o), { status, headers: { 'content-type': 'application/json', 'access-control-allow-origin': '*', 'cache-control': max ? `public, max-age=${max}` : 'no-store' } })

export async function onRequestGet({ request, env, waitUntil }) {
  const url = new URL(request.url)
  const date = url.searchParams.get('date') || ''
  if (!/^\d{4}-\d{2}-\d{2}$/.test(date)) return json({ message: 'Use ?date=YYYY-MM-DD (UTC).' }, 400)
  const start = Date.parse(`${date}T00:00:00Z`), end = start + 86400e3
  if (!Number.isFinite(start) || start > Date.now()) return json({ message: 'Date is in the future.' }, 400)
  if (!env.ERRLOG) return json({ date, volumeUsd: 0, swaps: 0, chains: {} }, 200, 60)
  const ended = end <= Date.now(), ttl = ended ? 86400 : 600
  const key = new Request(`${url.origin}/__cache/volume-v2-${date}`)
  const hit = await caches.default.match(key)
  if (hit) return hit

  const stored = `vol:d:${date}`
  if (ended && Date.now() - end > RETAIN_DAYS * 86400e3) {
    const kept = await env.ERRLOG.get(stored, 'json').catch(() => null)
    if (kept && kept.date === date) return json(kept, 200, 86400)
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
  const chains = {}
  let volume = 0, swaps = 0
  for (const k of keys) {
    const m = k.metadata
    if (!m || !m.done || m.dup || m.done < start || m.done >= end) continue
    // Only the USD value the route itself reported (m.u comes from the browser and is never counted)
    const usd = Math.min(Math.max(Number(m.usd) || 0, 0), 5_000_000)
    const c = CHAIN[m.fc] || 'other'
    chains[c] = Math.round(((chains[c] || 0) + usd) * 100) / 100
    volume += usd; swaps++
  }
  const body = { date, volumeUsd: Math.round(volume * 100) / 100, swaps, chains }
  const res = json(body, 200, ttl)
  waitUntil?.(caches.default.put(key, res.clone()))
  // A finished day inside the record window: keep its total for good (refreshed each time it is recomputed)
  if (ended) waitUntil?.(env.ERRLOG.put(stored, JSON.stringify(body)))
  return res
}
