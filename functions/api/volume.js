// GET /api/volume?date=YYYY-MM-DD → completed volume for one UTC day, split by source chain (public, for DefiLlama).
// Only swaps verified as completed with their own route are counted (the same records as /analytics);
// duplicates of the same on-chain swap are left out. No addresses, transaction ids or IPs are returned.
// Chain keys are DefiLlama's chain names; volume is attributed to the chain the user sent from.
// Days that have ended are cached for a day, today for 10 minutes (protects the KV list quota).
const CHAIN = {
  BTC: 'bitcoin', ETH: 'ethereum', BSC: 'bsc', AVAX: 'avax', BASE: 'base', ARB: 'arbitrum', SOL: 'solana', TRON: 'tron',
  LTC: 'litecoin', DOGE: 'doge', BCH: 'bitcoincash', ZEC: 'zcash', XMR: 'monero', XRP: 'ripple', GAIA: 'cosmos',
  THOR: 'thorchain', DASH: 'dash', ADA: 'cardano', HOOD: 'robinhood', HYPE: 'hyperliquid', MAYA: 'mayachain',
}
const json = (o, status = 200, max = 0) => new Response(JSON.stringify(o), { status, headers: { 'content-type': 'application/json', 'access-control-allow-origin': '*', 'cache-control': max ? `public, max-age=${max}` : 'no-store' } })

export async function onRequestGet({ request, env, waitUntil }) {
  const url = new URL(request.url)
  const date = url.searchParams.get('date') || ''
  if (!/^\d{4}-\d{2}-\d{2}$/.test(date)) return json({ message: 'Use ?date=YYYY-MM-DD (UTC).' }, 400)
  const start = Date.parse(`${date}T00:00:00Z`), end = start + 86400e3
  if (!Number.isFinite(start) || start > Date.now()) return json({ message: 'Date is in the future.' }, 400)
  if (!env.ERRLOG) return json({ date, volumeUsd: 0, swaps: 0, chains: {} }, 200, 60)
  const ended = end <= Date.now(), ttl = ended ? 86400 : 600
  const key = new Request(`${url.origin}/__cache/volume-v1-${date}`)
  const hit = await caches.default.match(key)
  if (hit) return hit

  const keys = []
  let cursor
  for (let i = 0; i < 10; i++) {
    const r = await env.ERRLOG.list({ prefix: 't:', cursor })
    keys.push(...r.keys)
    if (r.list_complete) break
    cursor = r.cursor
  }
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
  const res = json({ date, volumeUsd: Math.round(volume * 100) / 100, swaps, chains }, 200, ttl)
  waitUntil?.(caches.default.put(key, res.clone()))
  return res
}
