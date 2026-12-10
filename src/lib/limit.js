// Limit orders: the user sets a target price and the protocol swaps by itself when the price is reached.
// Two sources:
//  - THORChain: limit swap with a "=<" memo. Funds wait in THORChain vaults; on expiry the remainder is refunded automatically.
//    Works with wallet-free (memoless) sending. At most ~3 days (43,200 blocks).
//  - NEAR Intents: 1Click /v0/orders. Order-specific deposit address; cancel is one request with our key.
// Price is always in the form "1 FROM = price TO".
import { CONFIG } from "../config";
import { thorGet } from "./thor";
import { tokens, match, toBase } from "./near";
import { qrDataUrl } from "./qr";

const BLOCK_SECONDS = 6;               // THORChain block time (approximate)
export const THOR_MAX_TTL = 43_200;    // StreamingLimitSwapMaxAge (~3 days)

// Expiry options (ms). At most ~3 days on THORChain.
export const EXPIRY_OPTIONS = [
  { id: "1h", label: "1 hour", ms: 3_600_000 },
  { id: "1d", label: "1 day", ms: 86_400_000 },
  { id: "3d", label: "3 days", ms: 3 * 86_400_000 },
];

// Minimum output in 1e8 units (the format THORChain expects)
export const minOut1e8 = (amount, price) => {
  const v = Number(amount) * Number(price);
  return Number.isFinite(v) && v > 0 ? Math.floor(v * 1e8) : 0;
};

// NEAR price text: no scientific notation, at most 10 decimals
const priceStr = (p) => {
  const s = Number(p).toFixed(10).replace(/\.?0+$/, "");
  return s === "0" ? "" : s;
};

// ---------------- THORChain ----------------

// Set the TTL (in blocks) in the memo: "=<:ASSET:DEST:LIM/TTL/QTY"
export function withTtl(memo, ttlBlocks) {
  const parts = memo.split(":");
  if (parts.length < 4 || !parts[0].startsWith("=<")) return memo;
  const lim = parts[3].split("/");
  lim[1] = String(Math.max(1, Math.min(THOR_MAX_TTL, Math.round(ttlBlocks))));
  if (lim.length < 3) lim[2] = "0";
  parts[3] = lim.join("/");
  return parts.join(":");
}

export async function thorLimitQuote({ from, to, amount, price, dest }) {
  const target = minOut1e8(amount, price);
  if (!target) throw new Error("Enter a valid target price.");
  const p = new URLSearchParams({
    from_asset: from.id, to_asset: to.id, amount: String(Math.round(Number(amount) * 1e8)),
    target_out: String(target),
  });
  if (dest) p.set("destination", dest);
  const q = await thorGet(`${CONFIG.THORNODE}/thorchain/quote/limit?${p}`);
  if (!q.memo || !q.memo.startsWith("=<")) throw new Error("THORChain didn't return limit order instructions. Try again.");
  return { ...q, target };
}

export const thorTtlBlocks = (ms) => Math.min(THOR_MAX_TTL, Math.round(ms / 1000 / BLOCK_SECONDS));

// ---------------- NEAR Intents ----------------

async function orders(path, body, extra = {}) {
  const r = await fetch(`${CONFIG.NEAR_API}${path}`, body
    ? { method: "POST", headers: { "content-type": "application/json", ...extra }, body: JSON.stringify(body) }
    : { method: path.endsWith("/cancel") ? "POST" : "GET" });
  const j = await r.json().catch(() => ({}));
  if (!r.ok) {
    const e = (j.errors || [])[0] || {};
    const d = String(e.detail || j.message || `NEAR Intents request failed (${r.status})`);
    let msg = d;
    if (/not supported/i.test(d) || /internal server error/i.test(d)) msg = "NEAR Intents doesn't support limit orders for this pair yet. Try THORChain.";
    else if (/minimum|too small|below/i.test(d)) msg = "This order is below NEAR Intents' minimum size.";
    throw Object.assign(new Error(msg), { status: r.status, code: e.code });
  }
  return j;
}

export async function nearLimitSupported(from, to) {
  const list = await tokens();
  const fa = match(list, from), ta = match(list, to);
  // NEAR limit orders don't support BTC (for now)
  return !!(fa && ta && from.chain !== "BTC" && to.chain !== "BTC");
}

export async function nearLimitOpen({ from, to, amount, price, dest, refundAddr, ttlMs }) {
  const list = await tokens();
  const fa = match(list, from), ta = match(list, to);
  if (!fa || !ta) throw new Error("This pair isn't available on NEAR Intents.");
  const ps = priceStr(price);
  if (!ps) throw new Error("Enter a valid target price.");
  const j = await orders("/v0/orders", {
    data: {
      type: "orders",
      attributes: {
        orderType: "LIMIT", side: "SELL",
        baseAsset: fa.assetId, quoteAsset: ta.assetId,
        quantity: toBase(amount, fa.decimals).toString(), price: ps,
        depositType: "ORIGIN_CHAIN",
        refundTo: refundAddr, refundType: "ORIGIN_CHAIN",
        recipient: dest, recipientType: "DESTINATION_CHAIN",
        confidentiality: "basic",
        deadline: new Date(Date.now() + ttlMs).toISOString(),
      },
    },
  });
  const a = j.data?.attributes || {};
  if (!j.data?.id || !a.depositAddress) throw new Error("NEAR Intents didn't return a deposit address. Try again.");
  // Was the order opened for our addresses?
  if (a.recipient !== dest || a.refundTo !== refundAddr) throw new Error("Security check failed: the order doesn't match your addresses. Nothing was sent.");
  // The order's terms must be the ones the user set: assets, side, quantity and price
  const samePrice = Math.abs(Number(a.price) - Number(ps)) <= Number(ps) * 1e-9;
  let sameQty = false;
  try { sameQty = BigInt(a.quantity) === toBase(amount, fa.decimals); } catch { /* missing or not a number */ }
  if (a.baseAsset !== fa.assetId || a.quoteAsset !== ta.assetId || a.side !== "SELL" || a.orderType !== "LIMIT" || !sameQty || !samePrice)
    throw new Error("Security check failed: the order's terms don't match what you set. Nothing was sent.");
  // Limit orders are always requested as confidential; NEAR always returns the field (required in its schema), so a
  // missing or different value fails closed.
  if (a.confidentiality !== "basic") throw new Error("NEAR didn't confirm the confidential route. Nothing was sent. Try again.");
  const toDataURL = qrDataUrl;
  const qr = await toDataURL(a.depositAddress, { margin: 1, width: 240 });
  const now = Date.now();
  const orderExpiresAt = Date.parse(a.deadline || "") || now + ttlMs;
  return {
    source: "near", kind: "limit", id: j.data.id,
    address: a.depositAddress, memo: a.depositMemo || "",
    amount: String(amount), qr,
    // Deposit window: at most 30 min (separate from the order's expiry)
    expiresAt: Math.min(orderExpiresAt, now + 30 * 60_000), createdAt: now,
    expectedOut: Number(amount) * Number(price),
    limit: { price: Number(price), orderExpiresAt },
    // Only this browser can cancel the order: the server signs the order id at creation (not part of tracking links)
    cancelToken: j.meta?.meritCancel || "",
  };
}

// Status: { phase, filledIn, filledOut, done, explorer }
// phase: awaiting | open | partial | filled | canceling | canceled | expired
export async function nearLimitStatus(id) {
  const j = await orders(`/v0/orders/${encodeURIComponent(id)}`);
  const a = j.data?.attributes || {};
  const map = { AWAITING_DEPOSIT: "awaiting", UNTRIGGERED: "open", OPEN: "open", PARTIALLY_FILLED: "partial", FILLED: "filled", PENDING_CANCEL: "canceling", CANCELED: "canceled", EXPIRED: "expired" };
  const fills = a.partialFills || [];
  const sum = (k) => fills.reduce((s, f) => s + BigInt(f[k] || "0"), 0n);
  const outTx = a.payouts?.withdrawal?.txHash, refTx = a.payouts?.refund?.txHash;
  return {
    phase: map[a.fillStatus] || "open",
    filledIn: fills.length ? sum("amountIn").toString() : "0",
    filledOut: fills.length ? sum("amountOut").toString() : "0",
    // Filled ratio (0–1): filled input / total amount
    filledPct: fills.length && a.quantity ? Number((sum("amountIn") * 1000n) / BigInt(a.quantity)) / 1000 : 0,
    payoutDone: !!a.isPayoutStatusFinal,
    deposited: a.depositedAmount && a.depositedAmount !== "0",
    outTx: outTx || "", refundTx: refTx || "",
    explorer: "https://explorer.near-intents.org/",
  };
}

// cancelToken: given by the server when the order was placed (kept only in that browser). Without it the server refuses.
export async function nearLimitCancel(id, cancelToken) {
  if (!cancelToken) throw new Error("This order can only be canceled from the browser it was placed in.");
  await orders(`/v0/orders/${encodeURIComponent(id)}/cancel`, {}, { "x-merit-cancel": cancelToken });
}
