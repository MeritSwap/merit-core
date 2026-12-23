import { sameAddr, isValidAddress } from "./address";
import { CONFIG } from "../config";
import { qrDataUrl } from "./qr";

// Rift (api.rift.trade): a router that fills each order at the best price it finds across 30+ venues and its own
// market maker. Every order gets a deposit address, both into and out of Bitcoin, so no wallet is needed. Requests go
// through the /api/rift proxy (MeritSwap's key, RIFT_API_KEY, is added there; it also attributes the order to MeritSwap).
// Rift doesn't lock the rate: the order fills at the best price when the deposit arrives, so the payout can differ
// a little from the quote. If no venue can fill it, the deposit is refunded to the refund address.
// This file is part of MeritSwap's open-source core (AGPL-3.0, see LICENSE and ADDITIONAL-TERMS.md).
const API = CONFIG.RIFT_API;

// MeritSwap chain code → Rift chain name, and each chain's native coin in Rift's naming
const CHAIN = { BTC: "bitcoin", ETH: "ethereum", BSC: "bsc", ARB: "arbitrum", BASE: "base", SOL: "solana", HOOD: "robinhood" };
const NATIVE = { BTC: "btc", ETH: "eth", BSC: "bnb", ARB: "eth", BASE: "eth", SOL: "sol", HOOD: "eth" };
// Solana tokens are named by symbol here (MeritSwap keeps mints in lower case, Rift needs the exact case), so only the
// two stablecoins whose mints are known are used
const SOL_MINTS = { epjfwdd5aufqssqem2qn1xzybapc8g4weggkzwytdt1v: "usdc", es9vmfrzacermjfrf4h2fyd4kconky11mcce8benwnyb: "usdt" };
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

// A MeritSwap asset in Rift's "<chain>.<asset>" form, or null if Rift isn't used for it
export function riftAsset(a) {
  if (!a || a.lt) return null;
  const c = CHAIN[a.chain];
  if (!c) return null;
  if (!a.address) return String(a.symbol || "").toLowerCase() === NATIVE[a.chain] ? `${c}.${NATIVE[a.chain]}` : null;
  if (a.chain === "SOL") { const s = SOL_MINTS[String(a.address).toLowerCase()]; return s ? `solana.${s}` : null; }
  return /^0x[0-9a-f]{40}$/i.test(a.address) ? `${c}.${a.address.toLowerCase()}` : null;
}
export function riftPair(from, to) {
  const f = riftAsset(from), t = riftAsset(to);
  return f && t && f !== t ? { f, t } : null;
}

async function call(path, body) {
  const r = await fetch(`${API}/${path}`, body
    ? { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify(body) }
    : undefined);
  const j = await r.json().catch(() => ({}));
  if (!r.ok) {
    const msg = typeof j.error === "string" ? j.error : `Rift request failed (${r.status})`;
    // No venue can fill this pair (or Rift doesn't know the token): shown as "no route", not as an error
    const unsupported = path === "quote" && r.status >= 400 && r.status < 500 && r.status !== 429 && !/minimum|too (small|low)|below/i.test(msg);
    throw Object.assign(new Error(unsupported ? "No Rift route for this pair" : msg), { status: r.status, unsupported });
  }
  return j;
}

// "1.23456789123" → "123456789" (1e8 units, rounded down; no floats)
export function to1e8(v) {
  const m = /^(\d+)(?:\.(\d+))?$/.exec(String(v ?? "").trim());
  if (!m) return "0";
  return String(BigInt(m[1]) * 100000000n + BigInt(((m[2] || "") + "00000000").slice(0, 8)));
}

// Rough delivery time: a Bitcoin deposit waits for its confirmation; payouts to Bitcoin need one block
const eta = (from, to) => (from.chain === "BTC" ? 1800 : to.chain === "BTC" ? 900 : 180);

// Is the quote for the assets we asked for? Rift echoes a token as "<chain>.<its own symbol>" (USDT on Arbitrum is
// "arbitrum.usdt0"), so a token is checked by its chain, and a native coin exactly. A token asked for by contract
// must never come back as the chain's native coin.
const low = (v) => String(v || "").toLowerCase();
export function riftEchoOk(echo, asked, asset) {
  const e = low(echo), a = low(asked), chain = a.split(".")[0];
  if (!e || !a || e.split(".")[0] !== chain) return false;
  const native = `${chain}.${NATIVE[asset?.chain] || ""}`;
  return asset?.address ? e !== native : e === a;
}

// Integrator fee (public API only). Rift pays it to the app in the coin the user receives, in the payout itself, so the
// recipient is an address on that chain: EVM or Bitcoin.
const feeBody = (appFee) => (appFee ? { integrator_fee_bps: appFee.bps, integrator_fee_recipient: appFee.recipient } : {});
// The fee in Rift's answer must be exactly the one asked for: no fee when none was asked for, else the same rate paid to
// the same address. Returns a reason or "".
function feeProblem(o, appFee) {
  if (!appFee) return o.integrator_fee_bps || o.integrator_fee_recipient ? "carries a fee MeritSwap didn't ask for" : "";
  return Number(o.integrator_fee_bps) === appFee.bps && sameAddr(o.integrator_fee_recipient, appFee.recipient) ? "" : "doesn't carry the integrator fee that was asked for";
}
// The amount the app is paid, as the quote's delivery step states it: about the asked rate of the output, never more.
// Rift leaves a fee out that is too small to pay (Bitcoin's dust limit); such a quote isn't offered as one with a fee.
function feePaid(q, appFee) {
  const step = (Array.isArray(q.route) ? q.route : []).find((s) => s?.type === "delivery") || q.delivery;
  const fee = Number(step?.integrator_fee), total = Number(step?.amount_in);
  if (!(fee > 0)) throw new Error("The amount is too small for RIFT to pay the integrator fee.");
  if (!(total > 0) || fee > (total * appFee.bps) / 10_000 * 1.0001) throw new Error("Security check failed: the integrator fee is higher than asked for. Nothing was sent.");
  return to1e8(step.integrator_fee);
}

// Price comparison: "fast" mode gives each venue 1.5 s instead of up to 10 s, so a slow venue can't hold the Rift row
// back (measured 2026-12-13: same price as "optimal" on BTC, USDT and SOL pairs). Opening an order uses the default
// "optimal" quote, which the price check then compares with this one.
export async function riftQuote({ from, to, amount, appFee = null }) {
  const p = riftPair(from, to);
  if (!p) throw Object.assign(new Error("No Rift route for this pair"), { unsupported: true });
  const q = await call("quote", { from: p.f, to: p.t, amount_in: String(amount), quote_mode: "fast", ...feeBody(appFee) });
  // A price for other coins than the ones asked for is never shown
  if (!riftEchoOk(q.from, p.f, from) || !riftEchoOk(q.to, p.t, to)) throw Object.assign(new Error("No Rift route for this pair"), { unsupported: true });
  const out = to1e8(q.estimated_amount_out);
  if (!(BigInt(out) > 0n)) throw new Error("Rift returned no price.");
  // MeritSwap adds no fee: a quote carrying one that wasn't asked for (the request was changed on the way) is refused
  const problem = feeProblem(q, appFee);
  if (problem) throw new Error(`Rift returned a quote that ${problem}.`);
  const paid = appFee ? feePaid(q, appFee) : null;
  return {
    source: "rift",
    expected_amount_out: out,
    ...(paid ? { appFeeOutE8: paid } : {}),
    fees: null, // venue and network costs are included in the rate
    total_swap_seconds: eta(from, to),
    amountInUsd: 0,
    amountOutUsd: 0,
    venues: (q.route || []).filter((s) => s?.type === "venue").map((s) => s.venue).filter(Boolean).slice(0, 8),
  };
}

// Real swap: a fresh quote is turned into an order for the user's addresses, and every part of the order is checked
export async function riftOpen({ from, to, amount, dest, refundAddr, appFee = null }) {
  if (!dest || !refundAddr) throw new Error("Recipient and refund addresses are required.");
  const p = riftPair(from, to);
  if (!p) throw new Error("No Rift route for this pair");
  const q = await call("quote", { from: p.f, to: p.t, amount_in: String(amount), ...feeBody(appFee) });
  if (!UUID.test(q.id || "")) throw new Error("Rift didn't return a quote. Try again.");
  if (!riftEchoOk(q.from, p.f, from) || !riftEchoOk(q.to, p.t, to)) throw new Error("Security check failed: the swap's coins don't match. Nothing was sent.");
  const quoteFee = feeProblem(q, appFee);
  if (quoteFee) throw new Error(`Security check failed: the quote ${quoteFee}. Nothing was sent.`);
  if (appFee) feePaid(q, appFee);
  const o = await call("order", { quote_id: q.id, to_address: dest, refund_address: refundAddr });
  // Security: is the order for this quote, this recipient, this refund address, these assets and this amount?
  if (!UUID.test(o.id || "") || o.quote_id !== q.id) throw new Error("Security check failed: the order doesn't match the quote. Nothing was sent.");
  if (!sameAddr(o.to_address, dest)) throw new Error("Security check failed: the swap's recipient doesn't match yours. Nothing was sent.");
  if (!o.refund_address || !sameAddr(o.refund_address, refundAddr)) throw new Error("Security check failed: the swap's refund address doesn't match yours. Nothing was sent.");
  if (low(o.from) !== low(q.from) || low(o.to) !== low(q.to)) throw new Error("Security check failed: the swap's coins don't match. Nothing was sent.");
  const orderFee = feeProblem(o, appFee);
  if (orderFee) throw new Error(`Security check failed: the swap ${orderFee}. Nothing was sent.`);
  const want = Number(amount), got = Number(o.amount_in);
  if (!(got > 0) || Math.abs(got - want) > want * 1e-6) throw new Error("Security check failed: the deposit amount doesn't match. Nothing was sent.");
  if (!o.deposit_address) throw new Error("Rift didn't return a deposit address. Try again.");
  // The deposit address must be a real address on the chain the user sends from, and never one of the user's own
  if (!isValidAddress(from.chain, String(o.deposit_address).trim()) || sameAddr(o.deposit_address, dest) || sameAddr(o.deposit_address, refundAddr))
    throw new Error("Security check failed: the deposit address isn't valid for this swap. Nothing was sent.");
  const qr = await qrDataUrl(o.deposit_address, { margin: 1, width: 240 });
  const now = Date.now();
  return {
    source: "rift",
    id: o.id,
    address: o.deposit_address,
    amount: String(amount),
    qr,
    // Rift watches the address for 7 days; for price freshness it's shown to the user for 30 min
    expiresAt: now + 30 * 60_000,
    createdAt: now,
    expectedOut: Number(to1e8(q.estimated_amount_out)) / 1e8,
    // MeritSwap's server tags the orders it opened, so the swap record can prove the order came from MeritSwap
    ...(typeof o.merit_open === "string" && /^[A-Za-z0-9_-]{24}$/.test(o.merit_open) ? { openTag: o.merit_open } : {}),
  };
}

// Rift marks an order "delivered" only once its Bitcoin payout is in a block, which can take half an hour or more.
// Until then the payout is looked up on the Bitcoin network itself (mempool.space, read only), so the user sees
// "Payout sent" with the transaction instead of a spinner. It is only for display: a swap counts as done, and as
// volume, only when Rift reports it delivered.
const MEMPOOL = "https://mempool.space/api";
const BTC_ADDR = /^(bc1[02-9ac-hj-np-z]{11,87}|[13][1-9A-HJ-NP-Za-km-z]{25,34})$/;
export async function btcPayoutTx({ dest, expectedOut, since }) {
  if (!BTC_ADDR.test(String(dest || "")) || !(Number(expectedOut) > 0)) return "";
  const r = await fetch(`${MEMPOOL}/address/${encodeURIComponent(dest)}/txs`);
  if (!r.ok) return "";
  const txs = await r.json().catch(() => []);
  const want = Math.round(Number(expectedOut) * 1e8), from = Math.floor(Number(since || 0) / 1000) - 600;
  for (const t of Array.isArray(txs) ? txs : []) {
    // Only a payment that arrived after the order was opened, and close to the quoted amount (Rift fills at the
    // price when the deposit lands, so a few percent either way)
    // Without the order's time, only payments still waiting for a block are considered
    if (t?.status?.confirmed && !(since && t.status.block_time >= from)) continue;
    const got = (t?.vout || []).filter((v) => v?.scriptpubkey_address === dest).reduce((n, v) => n + (Number(v.value) || 0), 0);
    if (got > 0 && Math.abs(got - want) <= want * 0.05 && /^[0-9a-f]{64}$/.test(t.txid || "")) return t.txid;
  }
  return "";
}

// Status → { status, type, in, out, outAmount, failed, review }; null while nothing was deposited.
// With watch ({ to, dest, expectedOut, since }), a Bitcoin payout Rift hasn't reported yet is looked up as above.
// A transaction id as Rift reports it: hex (Bitcoin, EVM with or without 0x) or a Solana signature. Anything else is
// dropped, so a malformed value never reaches a link or the page.
const TXID = /^(?:0x)?[0-9a-fA-F]{64}$|^[1-9A-HJ-NP-Za-km-z]{64,90}$/;
const txid = (v) => (TXID.test(String(v || "")) ? String(v) : "");
export async function riftStatus(id, watch = null) {
  if (!UUID.test(id || "")) return null;
  const raw = await call(`order/${id}`);
  const o = { ...raw, deposit_tx: txid(raw.deposit_tx), payout_tx: txid(raw.payout_tx) };
  const base = { in: [{ txID: o.deposit_tx }], explorer: "" };
  if ((o.status === "funded" || o.status === "executing") && !o.payout_tx && watch?.to?.chain === "BTC") {
    const tx = await btcPayoutTx(watch).catch(() => "");
    if (tx) return { ...base, status: "pending", type: "swap", out: [{ txID: tx }], sending: true };
  }
  switch (o.status) {
    case "delivered": return { ...base, status: "success", type: "swap", out: [{ txID: o.payout_tx || "" }], outAmount: Number(o.amount_out) > 0 ? Number(o.amount_out) : undefined };
    case "refunded": return { ...base, status: "refund", type: "refund", out: [{ txID: o.payout_tx || "" }] };
    // Halted by Rift's address screening, or a refund that couldn't be sent: Rift's team finishes it by hand
    case "frozen": return { ...base, status: "pending", type: "swap", out: [{ txID: "" }], failed: true, review: true };
    case "funded": case "executing": return { ...base, status: "pending", type: "swap", out: [{ txID: o.payout_tx || "" }] };
    default: return o.deposit_tx ? { ...base, status: "pending", type: "swap", out: [{ txID: "" }] } : null;
  }
}
