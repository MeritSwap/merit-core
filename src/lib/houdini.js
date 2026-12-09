// Houdini (Private swap): a private route through two separate exchanges.
// Requests go through the /api/houdini proxy; the key and Houdini's mandatory compliance headers
// (IP, browser, time zone) are added on the server. Merit stores none of them.
import { sameAmount } from "./guard";
const API = "/api/houdini/v2";

const tz = () => { try { return Intl.DateTimeFormat().resolvedOptions().timeZone || "UTC"; } catch { return "UTC"; } };

async function call(path, body) {
  const r = await fetch(`${API}/${path}`, {
    method: body ? "POST" : "GET",
    headers: { "x-user-timezone": tz(), ...(body ? { "content-type": "application/json" } : {}) },
    ...(body ? { body: JSON.stringify(body) } : {}),
  });
  const j = await r.json().catch(() => ({}));
  if (!r.ok) throw Object.assign(new Error(friendly(j, r.status)), { status: r.status, code: j.code });
  return j;
}

function friendly(j, status) {
  if (status === 429) return /open swaps/i.test(j.message || "") ? j.message : "Too many requests. Please wait a minute and try again.";
  if (status === 503) return "Private swaps are not available right now.";
  if (status === 403 || j.code === "RESTRICTED_COUNTRY" || /country|region|restricted/i.test(j.message || "")) return "Private swaps aren't available in your region.";
  if (/address/i.test(j.message || "") && /invalid|valid/i.test(j.message || "")) return "That address isn't valid for this chain.";
  return j.message || `Private route request failed (${status})`;
}

// Merit chain code -> Houdini chain name (shortName)
const CHAIN = {
  BTC: "bitcoin", ETH: "ethereum", BSC: "bsc", BASE: "base", ARB: "arbitrum", AVAX: "avalanche", SOL: "solana",
  XRP: "ripple", DOGE: "doge", LTC: "litecoin", BCH: "bch", TRON: "tron", GAIA: "cosmoshub-4", ZEC: "Zcash",
  DASH: "dash", ADA: "cardano", XMR: "monero", THOR: "thorchain",
};

// Merit asset -> Houdini token id (24 characters). Only the selected coin is queried; the result is cached in the browser.
const cache = new Map();
export function houdiniToken(a) {
  if (!a) return Promise.resolve(null);
  const chain = CHAIN[a.chain];
  if (!chain) return Promise.resolve(null);
  if (!cache.has(a.id)) {
    const q = new URLSearchParams({ hasCex: "true", chain, symbol: a.symbol, mainnet: a.address ? "false" : "true", pageSize: "50" });
    cache.set(a.id, call(`tokens?${q}`).then((j) => {
      const list = j.tokens || [];
      const t = a.address
        ? list.find((x) => (x.address || "").toLowerCase() === a.address.toLowerCase())
        // Native coin: the entry without a contract address and with the same symbol. No fallback to another entry
        // (a wrong token would be quoted and the deposit would not match).
        : list.find((x) => !x.address && String(x.symbol || "").toUpperCase() === String(a.symbol).toUpperCase());
      return t && t.enabled !== false ? { id: t.id, decimals: t.decimals, memoNeeded: !!t.chainData?.memoNeeded, explorer: t.chainData?.explorerUrl || "" } : null;
    }).catch((e) => { cache.delete(a.id); throw e; }));
  }
  return cache.get(a.id);
}

// Best private quote: amount within limits, no error, highest output
export async function houdiniQuote({ from, to, amount }) {
  const [f, t] = await Promise.all([houdiniToken(from), houdiniToken(to)]);
  if (!f || !t) { const e = new Error(`Private swaps aren't available for ${!f ? from.symbol : to.symbol} on this network.`); e.unsupported = true; throw e; }
  const q = new URLSearchParams({ amount: String(amount), from: f.id, to: t.id, types: "private" });
  const j = await call(`quotes?${q}`);
  const all = (j.quotes || []).filter((x) => x.type === "private" && !x.error && !x.filtered && x.quoteId && Number(x.amountOut) > 0);
  const n = Number(amount);
  const fits = all.filter((x) => (!x.min || n >= x.min) && (!x.max || n <= x.max));
  const best = fits.sort((a, b) => Number(b.amountOut) - Number(a.amountOut))[0];
  if (!best) {
    const mins = all.map((x) => Number(x.min)).filter((v) => v > 0).sort((a, b) => a - b);
    if (mins.length && n < mins[0]) throw Object.assign(new Error(`Minimum for a private swap is ${+mins[0].toPrecision(6)} ${from.symbol}.`), { min: mins[0] });
    throw new Error("No private route for this amount right now.");
  }
  return {
    source: "houdini",
    quoteId: best.quoteId,
    amountIn: n,
    amountOut: Number(best.amountOut),
    amountOutUsd: Number(best.amountOutUsd) || 0,
    minutes: Number(best.duration) || 0,
    min: Number(best.min) || 0,
    needsRefund: !!best.requiresRefundAddress,
    markupPct: best.markupType === "percentage" ? Number(best.apiMarkupValue) || 0 : best.markupType === "bp" ? (Number(best.apiMarkupValue) || 0) / 100 : 0,
    at: Date.now(),
  };
}

// Create the order: returns a single-use deposit address
export async function houdiniOpen({ quote, dest, refundAddr }) {
  const o = await call("exchanges", { quoteId: quote.quoteId, addressTo: dest, ...(refundAddr ? { refundAddress: refundAddr } : {}) });
  if (!o.houdiniId || !o.depositAddress) throw new Error("Houdini didn't return a deposit address. Nothing was sent. Try again.");
  // Fail closed: an order without a recipient in the answer can't be checked, so it isn't used.
  if (!o.receiverAddress || String(o.receiverAddress).toLowerCase() !== String(dest).toLowerCase())
    throw new Error("Security check failed: the order's recipient doesn't match your address. Nothing was sent.");
  // The amount to send must be the amount the user confirmed (fails closed if missing)
  sameAmount({ amount: o.inAmount }, quote.amountIn);
  const { toDataURL } = await import("qrcode");
  const qr = await toDataURL(o.depositAddress, { margin: 1, width: 240 });
  const now = Date.now();
  const exp = Date.parse(o.expires);
  return {
    source: "houdini",
    id: o.houdiniId,
    address: o.depositAddress,
    memo: o.depositTag || "",
    qr,
    amount: String(o.inAmount),
    expectedOut: Number(o.outAmount) || quote.amountOut,
    inUsd: Number(o.inAmountUsd) || 0,
    createdAt: now,
    expiresAt: exp > now ? Math.min(exp, now + 24 * 3600_000) : now + 30 * 60_000,
  };
}

// Status: null if no deposit was seen; otherwise { status, type, stage, out, explorer, outAmount }
const STAGE = {
  DEPOSIT_DETECTED: "Deposit detected — waiting for confirmations…",
  EXCHANGE_IN_PROGRESS: "First exchange in progress…",
  SENDING_TO_INTERMEDIARY: "Moving funds through the private route…",
  REACHED_INTERMEDIARY: "Moving funds through the private route…",
  INITIATING_SECOND_EXCHANGE: "Starting the second exchange…",
  SECOND_EXCHANGE_IN_PROGRESS: "Second exchange in progress…",
  SENDING_TO_RECEIVER: "Sending to your address…",
};
export async function houdiniStatus(id) {
  const o = await call(`orders/${encodeURIComponent(id)}`);
  const ds = o.displayStatus;
  if (!ds || ds === "WAITING_FOR_DEPOSIT" || ds === "EXPIRED" || ds === "DELETED") return null;
  const done = ds === "SWAP_COMPLETED", refund = ds === "REFUNDED", failed = ds === "FAILED";
  const outTx = o.transactionHash || "";
  const inExplorer = o.inHash && o.inToken?.chainData?.explorerUrl ? o.inToken.chainData.explorerUrl.replace("{txHash}", o.inHash) : "";
  return {
    status: done ? "success" : refund || failed ? "refund" : "pending",
    type: refund || failed ? "refund" : "swap",
    failed: failed || !!o.actionRequired,
    stage: STAGE[ds] || "",
    in: [{ txID: o.inHash || "" }],
    out: [{ txID: outTx }],
    sending: ds === "SENDING_TO_RECEIVER",
    outAmount: done ? Number(o.outAmount) || 0 : 0,
    explorer: o.hashUrl || inExplorer || "",
  };
}

export const HOUDINI_SUPPORT = "https://t.me/HoudiniSwapSupport_Bot";
