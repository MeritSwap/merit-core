import { CONFIG } from "../config";
import { memoHasDest } from "./guard";
import { qrDataUrl } from "./qr";

const headers = { "x-client-id": CONFIG.CLIENT_ID };

const wait = (ms) => new Promise((r) => setTimeout(r, ms));

async function req(url, opts = {}, tries = 3) {
  let r;
  try {
    r = await fetch(url, { ...opts, headers: { ...headers, ...(opts.body ? { "content-type": "application/json" } : {}), ...opts.headers } });
  } catch {
    throw Object.assign(new Error("Network error"), { transient: true });
  }
  // Temporary congestion (429) or server error: for read requests, wait briefly and retry
  const busy = r.status === 429 || r.status >= 500;
  if (busy && !opts.body && tries > 1) { await wait(tries === 3 ? 700 : 1800); return req(url, opts, tries - 1); }
  const j = await r.json().catch(() => ({}));
  const msg = j?.error?.message || (typeof j.error === "string" && j.error) || (j.code && j.message) || (!r.ok && (j.message || `Request failed (${r.status})`));
  if (msg || j.success === false) throw Object.assign(new Error(msg || j.message || "Request failed"), { transient: busy });
  return j;
}

// THORNode and Midgard are called directly first (from the user's own browser, with their own IP quota).
// Liquify allows requests from browsers; if it's unreachable or the quota is used up, fall back to the site's /api forwarding
// (which in turn falls back to THORChain's official endpoints).
const DIRECT = [
  [CONFIG.THORNODE, "https://gateway.liquify.com/chain/thorchain_api"],
  [CONFIG.MIDGARD, "https://gateway.liquify.com/chain/thorchain_midgard"],
];
async function get(url) {
  // Direct calls are for the browser (the user's own quota); on the server the proxy is the single path
  const d = typeof document !== "undefined" && DIRECT.find(([proxy]) => url.startsWith(proxy + "/"));
  if (d) {
    try { return await req(d[1] + url.slice(d[0].length), {}, 1); }
    catch (e) { if (!e.transient) throw e; }
  }
  return req(url);
}
const post = (url, body) => req(url, { method: "POST", body: JSON.stringify(body) });
// So other modules such as limit orders use the same direct/fallback read path
export const thorGet = get;

// "ETH.USDC-0XA0B8..." -> parts
export function parseAsset(id) {
  const [chain, rest] = id.split(".");
  const [symbol, address] = rest.split("-");
  return { id, chain, symbol, address: address ? address.toLowerCase() : null };
}

// All receivable assets (THORChain pools)
export async function fetchAssets() {
  const pools = await get(`${CONFIG.MIDGARD}/v2/pools?status=available`);
  const ref = pools.find((p) => Number(p.runeDepth) > 0) || {};
  const runeUSD = ref.runeDepth ? Number(ref.assetPriceUSD) * Number(ref.assetDepth) / Number(ref.runeDepth) : 0;
  const list = pools.map((p) => ({ ...parseAsset(p.asset), priceUSD: Number(p.assetPriceUSD) || 0, depthUSD: (Number(p.assetDepth) / 1e8) * Number(p.assetPriceUSD) || 0 }));
  list.push({ ...parseAsset("THOR.RUNE"), priceUSD: runeUSD, depthUSD: Infinity });
  return list.sort((a, b) => b.depthUSD - a.depthUSD);
}

// Assets that can be sent wallet-free (memoless)
export async function fetchMemolessAssets() {
  const j = await get(`${CONFIG.MEMOLESS}/assets`);
  return (j.assets || []).filter((a) => a.status === "Available").map((a) => ({ id: a.asset, decimals: a.decimals, priceUSD: a.priceUSD }));
}

// Has THORChain temporarily paused wallet-free swaps?
export async function isMemolessHalted() {
  const m = await get(`${CONFIG.THORNODE}/thorchain/mimir`);
  return Number(m.HALTMEMOLESS || 0) > 0;
}

export async function fetchInbound() {
  const arr = await get(`${CONFIG.THORNODE}/thorchain/inbound_addresses`);
  return Object.fromEntries(arr.map((x) => [x.chain, x]));
}

// THORName rules: 1 to 30 characters, letters, digits and + _ -. Names are compared in lower case.
const THORNAME_RE = /^[a-z0-9+_-]{1,30}$/;
export const isThorName = (s) => THORNAME_RE.test(String(s || ""));
// An integrator's THORName must exist and must not expire within ~1 day (14400 blocks): THORChain doesn't check the
// name when pricing, and a swap whose memo names a missing affiliate may not go through. Fails closed.
export async function thornameActive(name) {
  if (!isThorName(name)) return false;
  let rec;
  try { rec = await get(`${CONFIG.THORNODE}/thorchain/thorname/${name}`); }
  catch (e) { if (/doesn't exist|not found/i.test(e.message || "")) return false; throw e; }
  if (String(rec?.name || "").toLowerCase() !== name) return false;
  const last = await get(`${CONFIG.THORNODE}/thorchain/lastblock`);
  const height = Math.max(0, ...(Array.isArray(last) ? last : []).map((c) => Number(c?.thorchain) || 0));
  if (!(height > 0)) throw new Error("Couldn't read THORChain's block height. Try again.");
  return Number(rec.expire_block_height) > height + 14400;
}

// interval: blocks between parts of a streaming swap (1 = as fast as possible). A larger value spreads the swap over time.
// affiliate: { name, bps } for an integrator fee asked through the API; it replaces the MeritSwap tag and is never dropped.
export async function fetchQuote({ from, to, amount1e8, destination, slippageBps, interval = 1, affiliate = null }) {
  const p = new URLSearchParams({
    from_asset: from, to_asset: to, amount: String(amount1e8),
    streaming_interval: String(Math.max(1, Math.floor(interval))), streaming_quantity: "0",
  });
  if (slippageBps) p.set("tolerance_bps", String(slippageBps));
  if (destination) p.set("destination", destination);
  if (affiliate) {
    p.set("affiliate", affiliate.name);
    p.set("affiliate_bps", String(affiliate.bps));
    return get(`${CONFIG.THORNODE}/thorchain/quote/swap?${p}`);
  }
  // THORName tag: even with a 0 fee the swap is attributed to MeritSwap (volume record + eligibility for THORChain REVSHARE).
  // The user pays no extra fee. If the name somehow becomes invalid (expired etc.), the swap is tried without the tag.
  if (CONFIG.THORNAME) {
    const tagged = new URLSearchParams(p);
    tagged.set("affiliate", CONFIG.THORNAME);
    tagged.set("affiliate_bps", String(CONFIG.AFFILIATE_BPS || 0));
    try { return await get(`${CONFIG.THORNODE}/thorchain/quote/swap?${tagged}`); }
    catch (e) { if (!/thorname|affiliate/i.test(e.message || "")) throw e; }
  }
  return get(`${CONFIG.THORNODE}/thorchain/quote/swap?${p}`);
}

// Blocks between parts to spread the swap over ~the target time. THORChain's cap is STREAMINGSWAPMAXLENGTH = 14400 blocks (~24 hours).
export const SPREAD = { "1h": 3600, "6h": 21600, "24h": 86000 };
export function spreadInterval(seconds, maxQ) {
  const parts = Math.max(1, Number(maxQ) || 1);
  if (parts < 2) return 1;
  const blocks = Math.floor(seconds / 6);
  return Math.max(1, Math.min(Math.floor(blocks / (parts - 1)), Math.floor(14000 / parts)));
}

// Sets the minimum receive limit (LIM) in the memo: "=:ASSET:DEST:LIM/INT/QTY:..."
export function withLimit(memo, minOut1e8) {
  const parts = memo.split(":");
  while (parts.length < 4) parts.push("");
  const lim = parts[3].split("/");
  lim[0] = String(Math.max(0, Math.floor(minOut1e8)));
  parts[3] = lim.join("/");
  return parts.join(":");
}

// On Bitcoin and similar chains the memo is written into the transaction and can be at most 80 bytes.
// If it doesn't fit, the MeritSwap tag (":merit:0") is removed first; the user's price and minimum never change.
const UTXO = new Set(["BTC", "LTC", "DOGE", "BCH", "DASH", "ZEC"]);
export function fitMemo(memo, chain) {
  if (!UTXO.has(chain) || new TextEncoder().encode(memo).length <= 80) return memo;
  const parts = memo.split(":");
  if (CONFIG.THORNAME && parts.length >= 6 && parts[4].toLowerCase() === CONFIG.THORNAME && Number(parts[5]) === 0) parts.splice(4);
  return parts.join(":");
}

// 1) Register the memo -> reference + exact recommended amount
// 2) Preflight -> deposit address, QR, time left
export async function createDepositChannel({ asset, memo, amount, dest }) {
  const reg = await post(`${CONFIG.MEMOLESS}/register`, { asset, memo, requested_in_asset_amount: String(amount) });
  if (!reg.suggested_in_asset_amount || !reg.reference) throw new Error("Couldn't calculate the deposit amount. Try again.");
  const pre = await post(`${CONFIG.MEMOLESS}/preflight`, { asset, reference: reg.reference, amount: reg.suggested_in_asset_amount });
  const d = pre.data || {};
  if (!d.inbound_address) throw new Error("Couldn't prepare the deposit address. Try again.");
  // The registered memo must pay our recipient address (so a man in the middle can't change the recipient).
  // Fail closed: no memo in the answer means it can't be checked, so nothing is shown.
  if (!dest || !d.memo) throw new Error("Security check failed: couldn't confirm the swap instructions. Nothing was sent.");
  memoHasDest(d.memo, dest);
  // Instead of taking a ready QR from the service, we generate it ourselves from the address being verified
  const toDataURL = qrDataUrl;
  const qr = await toDataURL(d.inbound_address, { margin: 1, width: 240 });
  return {
    asset, reference: reg.reference, amount: reg.suggested_in_asset_amount,
    address: d.inbound_address, qr, memo: d.memo,
    // THORChain reserves the reference for ~6 hours; we give the user at most 30 min so the price doesn't wait that long
    expiresAt: Date.now() + Math.min(d.seconds_remaining || 0, 30 * 60) * 1000, createdAt: Date.now(),
  };
}

// Watch swaps to the recipient address via Midgard
export async function findSwap({ destination, fromAsset, toAsset, since }) {
  const j = await get(`${CONFIG.MIDGARD}/v2/actions?address=${encodeURIComponent(destination)}&type=swap,refund&limit=10`);
  const a = (j.actions || []).find((x) =>
    Number(x.date) / 1e6 >= since - 60_000 && x.in?.some((i) => i.coins?.some((c) => c.asset === fromAsset)));
  // The amount actually paid to the recipient in a completed swap (shown as "Received" on screen)
  if (a && a.status === "success" && toAsset) {
    const amt = (a.out || []).filter((o) => String(o.address || "").toLowerCase() === destination.toLowerCase())
      .flatMap((o) => o.coins || []).filter((c) => c.asset === toAsset).reduce((t, c) => t + Number(c.amount || 0), 0);
    if (amt > 0) return { ...a, outAmount: amt / 1e8 };
  }
  return a;
}
