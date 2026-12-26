// Maya Protocol: a "friendly fork" of THORChain. Same API format as THORChain (mayanode quote + midgard).
// Maya has no wallet-free (memoless) method: the user's wallet adds the memo, so this route is wallet-only.
import { CONFIG } from "../config";
import { parseAsset } from "./thor";

async function get(url) {
  const r = await fetch(url);
  const j = await r.json().catch(() => ({}));
  const msg = j?.error?.message || (typeof j.error === "string" && j.error) || (j.code && j.message) || (!r.ok && (j.message || `Request failed (${r.status})`));
  if (msg) throw new Error(msg);
  return j;
}

// Maya pools (CACAO isn't listed because it's the base asset; the MAYA token can't be swapped either)
export async function mayaPools() {
  const pools = await get(`${CONFIG.MAYA_MIDGARD}/pools?status=available`);
  return pools
    .filter((p) => p.asset !== "MAYA.MAYA" && Number(p.assetDepth) > 0)
    .map((p) => ({ ...parseAsset(p.asset), priceUSD: Number(p.assetPriceUSD) || 0, depthUSD: (Number(p.assetDepth) / 1e8) * Number(p.assetPriceUSD) || 0 }))
    .filter((a) => a.depthUSD >= 1000);
}

// MAYAName tag at 0%: names MeritSwap in the swap's memo, so the swap can be shown to be ours. It costs the user nothing.
// If the name isn't registered (or has expired), the quote is asked again without it, and the tag rests for 10 minutes.
let untaggedUntil = 0;
async function taggedQuote(p) {
  if (CONFIG.MAYANAME && Date.now() > untaggedUntil) {
    const t = new URLSearchParams(p);
    t.set("affiliate", CONFIG.MAYANAME); t.set("affiliate_bps", "0");
    try { return await get(`${CONFIG.MAYANODE}/quote/swap?${t}`); }
    catch (e) { if (!/mayaname|affiliate/i.test(e.message || "")) throw e; untaggedUntil = Date.now() + 600_000; }
  }
  return get(`${CONFIG.MAYANODE}/quote/swap?${p}`);
}

// Price quote; amounts in 1e8 base like THORChain
export async function mayaQuote({ from, to, amount, dest }) {
  const p = new URLSearchParams({
    from_asset: from.id, to_asset: to.id, amount: String(Math.round(Number(amount) * 1e8)),
    streaming_interval: "1", streaming_quantity: "0",
  });
  if (dest) p.set("destination", dest);
  const q = await taggedQuote(p);
  return { ...q, source: "maya", inAmount: amount };
}

// Status of a Maya swap sent with a wallet (latest swap/refund to the recipient address)
export async function findMayaSwap({ destination, fromAsset, toAsset, since }) {
  const j = await get(`${CONFIG.MAYA_MIDGARD}/actions?address=${encodeURIComponent(destination)}&type=swap,refund&limit=10`);
  const a = (j.actions || []).find((x) =>
    Number(x.date) / 1e6 >= since - 60_000 && x.in?.some((i) => i.coins?.some((c) => c.asset === fromAsset)));
  // The amount actually paid to the recipient in a completed swap
  if (a && a.status === "success" && toAsset) {
    const amt = (a.out || []).filter((o) => String(o.address || "").toLowerCase() === destination.toLowerCase())
      .flatMap((o) => o.coins || []).filter((c) => String(c.asset).toUpperCase() === String(toAsset).toUpperCase())
      .reduce((t, c) => t + Number(c.amount || 0), 0);
    if (amt > 0) return { ...a, outAmount: amt / 1e8 };
  }
  return a;
}

export const mayaTxUrl = (hash) => `https://www.mayascan.org/tx/${String(hash).replace(/^0x/i, "")}`;
