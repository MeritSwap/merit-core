// Live price summary fetched on the server for coin pair pages (THORChain, Maya, NEAR Intents;
// Monero pairs, which only Houdini's private route swaps, get the market rate from CoinGecko instead).
// Embedded in the HTML so search engines and visitors without JavaScript also see real, current numbers.
import { COINS, niceAmount, snapView } from '../../src/lib/pairs.js'

const THOR = ['https://gateway.liquify.com/chain/thorchain_api/', 'https://thornode.thorchain.network/']
const MAYA = 'https://mayanode.mayachain.info/mayachain/'
const ONECLICK = 'https://1click.chaindefuser.com/'
const UA = { 'user-agent': 'meritswap.com (+https://meritswap.com)', accept: 'application/json' }
const NEAR_CHAIN = { BTC: 'btc', ETH: 'eth', BSC: 'bsc', AVAX: 'avax', SOL: 'sol', XRP: 'xrp', DOGE: 'doge', LTC: 'ltc', BCH: 'bch', TRON: 'tron', ZEC: 'zec' }
// Placeholder recipient on the destination chain for NEAR prices (same as src/lib/near.js; nobody holds its key)
const EVM_PH = '0xCfaD270c9a0B9a4757E9D8C7C2c0d51bfE8F270D'
const PH = { ETH: EVM_PH, BSC: EVM_PH, AVAX: EVM_PH, BTC: 'bc1qg3g8m2uwewjv5t0x2ggtv9p05glzf3kueeggef', SOL: 'Fh79eDo3NvuDUDDyV9ujBg8SjBT2CCpTf8CUucMKQuo3',
  TRON: 'TBTnXud52DJ3GAD7eR2P7BDVkzUGZJMi7h', LTC: 'ltc1q2ajhw2zvax45rytuycfhhzfjt47xstlvzrt48d', DOGE: 'DD7CstekbsJRooWisoy4jAGfyTf1ZHtaLd',
  BCH: 'bitcoincash:qptk2aegfn56ksv30snpx7ufxfwhc6p0as20tk9fqh', ZEC: 't1RqiLy8FGnBjsSP25endKDCzLz7o55FB9f', XRP: 'r3yfLd5fJTQ9GoL39DyWBQfnaKv5NBMK6k' }

const parts = (c) => { const [chain, rest] = c.id.split('.'); const [symbol, address] = rest.split('-'); return { chain, symbol, address: address && address.toLowerCase() } }
const timed = (ms) => AbortSignal.timeout(ms)
async function getJson(url, init = {}) {
  const r = await fetch(url, { ...init, headers: { ...UA, ...(init.headers || {}) }, signal: timed(4000) })
  if (!r.ok) throw new Error(String(r.status))
  return r.json()
}
// A usable round amount: 0.0163 → 0.016, 3.48 → 3.5, 1530 → 1500
const nice = (x) => Number(niceAmount(x).toPrecision(6))
const fix = (x) => Number(x.toPrecision(6))

async function nearTokens(env) {
  const k = (env.NEAR_INTENTS_JWT || '').trim()
  const auth = !k ? {} : /^eyJ/.test(k) ? { authorization: `Bearer ${k}` } : { 'x-api-key': k }
  return { auth, list: await getJson(ONECLICK + 'v0/tokens', { headers: auth }) }
}
const nearMatch = (list, c) => {
  const a = parts(c), chain = NEAR_CHAIN[a.chain]
  return chain && list.find((t) => t.blockchain === chain && t.symbol.toUpperCase() === a.symbol && (a.address ? (t.contractAddress || '').toLowerCase() === a.address : !t.contractAddress))
}

async function thorLike(bases, A, B, amt) {
  const q = `quote/swap?from_asset=${encodeURIComponent(A.id)}&to_asset=${encodeURIComponent(B.id)}&amount=${Math.round(amt * 1e8)}`
  let last
  for (const b of bases) {
    try {
      const j = await getJson(b + (b.includes('mayachain') ? '' : 'thorchain/') + q)
      if (!j.expected_amount_out) throw new Error(j.error || 'no quote')
      return { out: Number(j.expected_amount_out) / 1e8, secs: Number(j.total_swap_seconds) || null }
    } catch (e) { last = e }
  }
  throw last
}

async function nearQ(n, A, B, amt) {
  const fa = nearMatch(n.list, A), ta = nearMatch(n.list, B)
  if (!fa || !ta) throw new Error('unsupported')
  const units = BigInt(Math.round(amt * 1e8)) * 10n ** BigInt(fa.decimals) / 10n ** 8n
  const body = { dry: true, swapType: 'EXACT_INPUT', slippageTolerance: 100, originAsset: fa.assetId, depositType: 'ORIGIN_CHAIN', destinationAsset: ta.assetId,
    amount: units.toString(), recipient: PH[parts(B).chain], recipientType: 'DESTINATION_CHAIN', refundTo: 'intents.near', refundType: 'INTENTS',
    deadline: new Date(Date.now() + 30 * 60_000).toISOString(), referral: 'merit' }
  const j = await getJson(ONECLICK + 'v0/quote', { method: 'POST', headers: { ...n.auth, 'content-type': 'application/json' }, body: JSON.stringify(body) })
  return { out: Number(j.quote.amountOut) / 10 ** ta.decimals, secs: Number(j.quote.timeEstimate) || null }
}

// Result: { t, amt, usd, pa, pb, routes:[{name,out,secs}] } — best first
export async function pairSnapshot(env, a, b) {
  const A = COINS[a], B = COINS[b]
  const n = await nearTokens(env).catch(() => null)
  const pa = n && nearMatch(n.list, A)?.price, pb = n && nearMatch(n.list, B)?.price
  if (!pa) throw new Error('no price')
  const amt = nice(1000 / pa)
  const tries = [
    ['THORChain', thorLike(THOR, A, B, amt)],
    ['Maya', thorLike([MAYA], A, B, amt)],
    ['NEAR Intents', n ? nearQ(n, A, B, amt) : Promise.reject(new Error('x'))],
  ]
  const res = await Promise.allSettled(tries.map((x) => x[1]))
  const routes = res.map((r, i) => r.status === 'fulfilled' && r.value.out > 0 ? { name: tries[i][0], out: fix(r.value.out), secs: r.value.secs } : null).filter(Boolean).sort((x, y) => y.out - x.out)
  if (!routes.length) throw new Error('no routes')
  return { t: Date.now(), amt, usd: Math.round(amt * pa), pa, pb: pb || null, routes }
}

// Monero pairs: the market rate from CoinGecko, clearly labeled as such. Houdini isn't asked from the server: its
// quotes require the visitor's own IP address, browser and time zone for compliance, which a cached page can't carry.
const CG = 'https://api.coingecko.com/api/v3/simple/price'
export async function marketSnapshot(env, a, b) {
  const A = COINS[a], B = COINS[b]
  if (!A?.cg || !B?.cg) throw new Error('no market id')
  const k = (env.COINGECKO_DEMO_KEY || '').trim()
  const j = await getJson(`${CG}?ids=${A.cg},${B.cg}&vs_currencies=usd&include_24hr_change=true`, { headers: k ? { 'x-cg-demo-api-key': k } : {} })
  const pa = Number(j[A.cg]?.usd), pb = Number(j[B.cg]?.usd)
  if (!(pa > 0 && pb > 0)) throw new Error('no price')
  const amt = nice(1000 / pa)
  const ch = (x) => (Number.isFinite(Number(x)) ? Math.round(Number(x) * 100) / 100 : null)
  return { t: Date.now(), kind: 'market', amt, usd: Math.round(amt * pa), pa, pb, ca: ch(j[A.cg]?.usd_24h_change), cb: ch(j[B.cg]?.usd_24h_change),
    routes: [{ name: 'Market rate', out: fix(amt * pa / pb), secs: null }] }
}

const esc = (t) => String(t).replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;')
const num = (x) => Number(x).toLocaleString('en-US', { maximumFractionDigits: x >= 100 ? 2 : x >= 1 ? 4 : 6 })
const usd = (x) => '$' + Number(x).toLocaleString('en-US', { maximumFractionDigits: x >= 100 ? 0 : 2 })

// HTML fragment readable without JavaScript
export function snapshotHtml(s, A, B) {
  const v = snapView(s)
  if (s.kind === 'market') return `<section><h2>${esc(A.sym)} to ${esc(B.sym)} market rate</h2>`
    + `<p>1 ${esc(A.sym)} ≈ ${num(v.rate)} ${esc(B.sym)} and 1 ${esc(B.sym)} ≈ ${num(1 / v.rate)} ${esc(A.sym)} at market prices from CoinGecko (${new Date(s.t).toUTCString()}). `
    + `A private swap pays somewhat less than this: the route's costs (Houdini says its partners' fees average about 2%) and network fees are included in the quote. MeritSwap adds 0%.</p>`
    + `<h3>${esc(A.sym)} to ${esc(B.sym)} at the market rate</h3><table><thead><tr><th>${esc(A.sym)}</th><th>${esc(B.sym)}</th><th>USD</th></tr></thead><tbody>`
    + v.rows.map((r) => `<tr><td>${num(r.a)} ${esc(A.sym)}</td><td>${num(r.b)} ${esc(B.sym)}</td><td>~${usd(r.u)}</td></tr>`).join('') + `</tbody></table></section>`
  return `<section><h2>Live ${esc(A.sym)} to ${esc(B.sym)} rate</h2>`
    + `<p>1 ${esc(A.sym)} ≈ ${num(v.rate)} ${esc(B.sym)} through ${esc(v.best.name)}, the best route when last checked (${new Date(s.t).toUTCString()}).</p>`
    + `<table><thead><tr><th>Route</th><th>You receive for ${num(s.amt)} ${esc(A.sym)} (~${usd(s.usd)})</th></tr></thead><tbody>`
    + s.routes.map((r) => `<tr><td>${esc(r.name)}</td><td>${num(r.out)} ${esc(B.sym)}</td></tr>`).join('') + `</tbody></table>`
    + `<h3>${esc(A.sym)} to ${esc(B.sym)} conversion table</h3><table><thead><tr><th>${esc(A.sym)}</th><th>${esc(B.sym)} (approx.)</th></tr></thead><tbody>`
    + v.rows.map((r) => `<tr><td>${num(r.a)} ${esc(A.sym)}</td><td>${num(r.b)} ${esc(B.sym)}</td></tr>`).join('') + `</tbody></table></section>`
}
