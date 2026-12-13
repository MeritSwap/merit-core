// Provable best price: a "receipt" for every swap and a daily Merkle root.
//
// Receipt: every route quote the browser saw when the swap was opened + quotes the Merit server requested
// independently at the same time (for THORChain and Maya with block height: anyone can re-query at that height and compare).
// No addresses, IPs or personal data. The full receipt text (raw) is stored; leaf = SHA-256(raw).
//
// Day close (UTC): that day's leaves are sorted by receipt id, the Merkle root is computed, and the root plus all
// leaves are written to a single text file. The file's SHA-256 is sent to OpenTimestamps calendars; within a few
// hours it is anchored in the Bitcoin blockchain. This file + the .ots file can be verified by anyone at opentimestamps.org.
// This way Merit cannot later change or delete a past receipt.
//
// KV (ERRLOG):
//   proof:r:<id>         → { raw, leaf, day }           (never deleted)
//   proof:l:<day>:<id>   → leaf                          (listed at day close)
//   proof:day:<day>      → { text, root, n, ids, ots: [base64…], at }

const enc = new TextEncoder()
export const hex = (b) => [...new Uint8Array(b)].map((x) => x.toString(16).padStart(2, '0')).join('')
const unhex = (h) => Uint8Array.from(h.match(/../g).map((x) => parseInt(x, 16)))
export const sha256 = async (data) => new Uint8Array(await crypto.subtle.digest('SHA-256', typeof data === 'string' ? enc.encode(data) : data))

// As in Bitcoin: a lone last element is paired with itself. Node = SHA-256(left || right) (raw 32 bytes)
export async function merkle(leavesHex) {
  let level = leavesHex.map(unhex)
  const layers = [level]
  while (level.length > 1) {
    const next = []
    for (let i = 0; i < level.length; i += 2) {
      const l = level[i], r = level[i + 1] || level[i]
      const both = new Uint8Array(64); both.set(l); both.set(r, 32)
      next.push(await sha256(both))
    }
    layers.push(next); level = next
  }
  return { root: level.length ? hex(level[0]) : '', layers }
}
// A leaf's path to the root: at each step the sibling's hash and whether the sibling is on the left or right
export function pathFor(layers, index) {
  const path = []
  for (let d = 0; d < layers.length - 1; d++) {
    const lv = layers[d], sib = index ^ 1
    path.push({ hash: hex(lv[sib] || lv[index]), side: sib < index ? 'left' : 'right' })
    index >>= 1
  }
  return path
}

export const dayOf = (ms) => new Date(ms).toISOString().slice(0, 10)

// ---------- Independent quotes (server) ----------
const THORNODE = ['https://gateway.liquify.com/chain/thorchain_api/', 'https://thornode.thorchain.network/']
const MAYANODE = ['https://mayanode.mayachain.info/']
const NEAR_CHAIN = { BTC: 'btc', ETH: 'eth', BSC: 'bsc', BASE: 'base', AVAX: 'avax', SOL: 'sol', XRP: 'xrp', DOGE: 'doge', LTC: 'ltc', BCH: 'bch', TRON: 'tron', ZEC: 'zec', ARB: 'arb', HOOD: 'hood' }

async function getJson(urls, init = {}, ms = 4500) {
  let last
  for (const u of [].concat(urls)) {
    try {
      const r = await fetch(u, { ...init, signal: AbortSignal.timeout(ms), headers: { accept: 'application/json', 'user-agent': 'meritswap.com proof', ...(init.headers || {}) } })
      const j = await r.json().catch(() => ({}))
      if (r.ok) return { j, base: u }
      last = new Error(j.message || `HTTP ${r.status}`)
      if (r.status < 500 && r.status !== 429) break
    } catch (e) { last = e }
  }
  throw last || new Error('unavailable')
}
const short = (e) => String(e?.message || e || 'error').replace(/\s+/g, ' ').slice(0, 90)

// THORChain / Maya: first the latest block, then a quote at that height (everyone gets the same answer at the same height)
async function nodeQuoteAt(bases, prefix, from, to, amount1e8) {
  const lb = await getJson(bases.map((b) => `${b}${prefix}/lastblock`))
  const rows = [].concat(lb.j)
  const height = Number(rows[0]?.thorchain || rows[0]?.mayachain || 0)
  if (!height) throw new Error('no height')
  const p = new URLSearchParams({ from_asset: from, to_asset: to, amount: String(amount1e8), height: String(height) })
  const q = await getJson(bases.map((b) => `${b}${prefix}/quote/swap?${p}`))
  return { out: (Number(q.j.expected_amount_out) / 1e8).toString(), height }
}

async function nearDry(from, to, amount, env) {
  const k = (env.NEAR_INTENTS_JWT || '').trim()
  const auth = !k ? {} : /^eyJ/.test(k) ? { Authorization: `Bearer ${k}` } : { 'X-API-Key': k }
  const { j: list } = await getJson('https://1click.chaindefuser.com/v0/tokens', { headers: auth })
  const find = (id) => {
    const [chain, rest] = id.split('.'); const [sym, addr] = rest.split('-')
    return list.find((t) => t.blockchain === NEAR_CHAIN[chain] && t.symbol.toUpperCase() === sym && (addr ? (t.contractAddress || '').toLowerCase() === addr.toLowerCase() : !t.contractAddress))
  }
  const fa = find(from), ta = find(to)
  if (!fa || !ta) throw new Error('pair not on NEAR Intents')
  const [i, f = ''] = String(amount).split('.')
  const base = (BigInt(i || '0') * 10n ** BigInt(fa.decimals) + BigInt((f + '0'.repeat(fa.decimals)).slice(0, fa.decimals) || '0')).toString()
  const { j } = await getJson('https://1click.chaindefuser.com/v0/quote', {
    method: 'POST', headers: { 'content-type': 'application/json', ...auth },
    body: JSON.stringify({ dry: true, swapType: 'EXACT_INPUT', slippageTolerance: 100, originAsset: fa.assetId, depositType: 'ORIGIN_CHAIN', destinationAsset: ta.assetId, amount: base, recipient: 'intents.near', recipientType: 'INTENTS', refundTo: 'intents.near', refundType: 'INTENTS', deadline: new Date(Date.now() + 1800e3).toISOString(), referral: 'merit' }),
  })
  return { out: String(Number(j.quote?.amountOutFormatted) || 0) }
}

export async function independentQuotes({ from, to, amount }, env) {
  const amt1e8 = Math.round(Number(amount) * 1e8)
  const cacao = /^MAYA\.CACAO$/.test(from) || /^MAYA\.CACAO$/.test(to)
  const jobs = {
    thorchain: () => nodeQuoteAt(THORNODE, 'thorchain', from, to, amt1e8),
    ...(cacao ? {} : { maya: () => nodeQuoteAt(MAYANODE, 'mayachain', from, to, amt1e8) }),
    near: () => nearDry(from, to, amount, env),
  }
  const names = Object.keys(jobs)
  const res = await Promise.allSettled(names.map((n) => jobs[n]()))
  const out = {}
  names.forEach((n, i) => { out[n] = res[i].status === 'fulfilled' && Number(res[i].value.out) > 0 ? res[i].value : { error: short(res[i].reason || 'no quote') } })
  return out
}

// ---------- Receipt ----------
const SOURCES = new Set(['thorchain', 'maya', 'near', 'chainflip', 'relay', 'bob', 'layerswap', 'rift', 'houdini', 'split'])
const ASSET = /^[A-Z0-9]{2,6}\.[A-Z0-9._-]{1,90}$/
const NUM = /^\d{1,14}(\.\d{1,18})?$/

// Strictly validate the route list sent by the browser; anything that doesn't fit is dropped
export function cleanSnap(snap, o) {
  if (!snap || typeof snap !== 'object' || !Array.isArray(snap.routes)) return null
  const from = String(o?.f?.id || '').toUpperCase().replace(/#.*$/, ''), to = String(o?.t?.id || '').toUpperCase().replace(/#.*$/, '')
  const amount = String(o?.n ?? '')
  if (!ASSET.test(from) || !ASSET.test(to) || !NUM.test(amount)) return null
  const chosen = String(snap.chosen || o.s || '')
  if (!SOURCES.has(chosen)) return null
  const routes = []
  for (const r of snap.routes.slice(0, 12)) {
    const route = String(r?.route || '')
    if (!SOURCES.has(route) || routes.some((x) => x.route === route)) continue
    if (r.out != null && NUM.test(String(r.out))) routes.push({ route, out: String(r.out) })
    else routes.push({ route, error: String(r.error || 'no quote').replace(/[^\w .,:'()%$/-]/g, '').slice(0, 80) || 'no quote' })
  }
  if (!routes.length) return null
  return { from, to, amount, chosen, routes }
}

export async function createReceipt(env, snap, indep) {
  const rand = crypto.getRandomValues(new Uint8Array(12))
  const id = 'r' + hex(rand)
  const now = Date.now(), day = dayOf(now)
  const quoted = snap.routes.filter((r) => r.out).sort((a, b) => Number(b.out) - Number(a.out))
  // Fixed key order: the same receipt always produces the same text (and the same hash)
  const receipt = {
    v: 1,
    id,
    time: new Date(now).toISOString(),
    swap: { from: snap.from, to: snap.to, amount: snap.amount },
    merit_fee: '0',
    chosen: snap.chosen,
    best_in_browser: quoted[0]?.route || null,
    browser_quotes: snap.routes,
    independent_quotes: indep,
    note: 'browser_quotes: what the user saw when they confirmed. independent_quotes: asked by meritswap.com server at the same moment; THORChain and Maya at the given block height, so anyone can re-ask a node at that height.',
  }
  const raw = JSON.stringify(receipt)
  const leaf = hex(await sha256(raw))
  await env.ERRLOG.put(`proof:r:${id}`, JSON.stringify({ raw, leaf, day }))
  await env.ERRLOG.put(`proof:l:${day}:${id}`, leaf)
  return { id, leaf }
}

// ---------- Day close ----------
const CALENDARS = ['https://a.pool.opentimestamps.org', 'https://b.pool.opentimestamps.org', 'https://a.pool.eternitywall.com']

export function dayText(day, root, ids, leaves) {
  return `Merit execution receipts\nday (UTC): ${day}\nreceipts: ${ids.length}\nmerkle root: ${root}\n`
    + `leaf = sha256(receipt text); node = sha256(left || right), raw 32-byte hashes; an odd last node is paired with itself\n`
    + `verify a receipt: https://meritswap.com/proof\nleaves (sorted by receipt id):\n`
    + ids.map((id, i) => `${id} ${leaves[i]}\n`).join('')
}

async function stamp(digest) {
  const out = []
  await Promise.all(CALENDARS.map(async (c) => {
    try {
      const r = await fetch(`${c}/digest`, { method: 'POST', body: digest, headers: { accept: 'application/vnd.opentimestamps.v1', 'content-type': 'application/x-www-form-urlencoded', 'user-agent': 'meritswap.com' }, signal: AbortSignal.timeout(8000) })
      if (r.ok) { const b = new Uint8Array(await r.arrayBuffer()); if (b.length > 10 && b.length < 4000) out.push(btoa(String.fromCharCode(...b))) }
    } catch { /* if one calendar doesn't answer, the others are enough */ }
  }))
  return out
}

async function listLeaves(kv, day) {
  const ids = [], leaves = []
  let cursor
  do {
    const page = await kv.list({ prefix: `proof:l:${day}:`, cursor })
    for (const k of page.keys) ids.push(k.name.slice(`proof:l:${day}:`.length))
    cursor = page.list_complete ? null : page.cursor
  } while (cursor)
  ids.sort()
  for (const id of ids) leaves.push(await kv.get(`proof:l:${day}:${id}`))
  return { ids, leaves }
}

export async function closeDay(env, day) {
  const kv = env.ERRLOG
  const done = await kv.get(`proof:day:${day}`, 'json')
  if (done) return done
  const { ids, leaves } = await listLeaves(kv, day)
  if (!ids.length || leaves.some((l) => !/^[0-9a-f]{64}$/.test(l || ''))) return null
  const { root } = await merkle(leaves)
  const text = dayText(day, root, ids, leaves)
  const ots = await stamp(await sha256(text))
  const rec = { text, root, n: ids.length, ids, ots, at: Date.now() }
  if (ots.length) await kv.put(`proof:day:${day}`, JSON.stringify(rec))
  return ots.length ? rec : null
}

// Close the last two unclosed days (each request tries at most once; 15 min after midnight because the KV list updates late)
let lastTry = 0
export async function maybeClose(env) {
  const now = Date.now()
  if (now - lastTry < 10 * 60_000) return
  lastTry = now
  if (new Date(now).getUTCHours() === 0 && new Date(now).getUTCMinutes() < 15) return
  for (const back of [1, 2]) {
    const day = dayOf(now - back * 86400_000)
    try { await closeDay(env, day) } catch { /* retried on the next request */ }
  }
}

// .ots file: header + version + SHA-256 op + file digest + calendar answers (branched with 0xff if more than one)
const MAGIC = Uint8Array.from([0x00, 0x4f, 0x70, 0x65, 0x6e, 0x54, 0x69, 0x6d, 0x65, 0x73, 0x74, 0x61, 0x6d, 0x70, 0x73, 0x00, 0x00, 0x50, 0x72, 0x6f, 0x6f, 0x66, 0x00, 0xbf, 0x89, 0xe2, 0xe8, 0x84, 0xe8, 0x92, 0x94])
export async function otsFile(rec) {
  const digest = await sha256(rec.text)
  const parts = rec.ots.map((b) => Uint8Array.from(atob(b), (c) => c.charCodeAt(0)))
  const chunks = [MAGIC, Uint8Array.of(0x01, 0x08), digest]
  parts.forEach((p, i) => { if (i < parts.length - 1) chunks.push(Uint8Array.of(0xff)); chunks.push(p) })
  const len = chunks.reduce((s, c) => s + c.length, 0), out = new Uint8Array(len)
  let o = 0; for (const c of chunks) { out.set(c, o); o += c.length }
  return out
}
