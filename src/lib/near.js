import { CONFIG } from "../config";
import { qrDataUrl } from "./qr";

// NEAR Intents (1Click API): quote -> swap-specific deposit address -> user sends -> automatic swap.
// Requests go through the /api/1click proxy; the key is added on the server and is not in the browser.
const API = CONFIG.NEAR_API;

export async function call(path, body) {
  const r = await fetch(`${API}${path}`, body
    ? { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify(body) }
    : undefined);
  const j = await r.json().catch(() => ({}));
  if (!r.ok) throw Object.assign(new Error(j.message || `NEAR Intents request failed (${r.status})`), { status: r.status });
  return j;
}

// THORChain chain code -> NEAR Intents "blockchain" name
const CHAIN = { BTC: "btc", ETH: "eth", BSC: "bsc", BASE: "base", AVAX: "avax", SOL: "sol", XRP: "xrp", DOGE: "doge", LTC: "ltc", BCH: "bch", TRON: "tron", ZEC: "zec", ARB: "arb", HOOD: "hood" };

let tokensPromise = null;
export function tokens() {
  if (!tokensPromise) tokensPromise = call("/v0/tokens").catch((e) => { tokensPromise = null; throw e; });
  return tokensPromise;
}
// Server: the token list from a stored snapshot, so a request doesn't have to fetch it again (engine.js)
export function nearSeed(list) { if (Array.isArray(list)) tokensPromise = Promise.resolve(list); }

// Same chain + same symbol + (for tokens) same contract; otherwise no match
export function match(list, a) {
  const chain = CHAIN[a.chain];
  if (!chain) return null;
  return list.find((t) => t.blockchain === chain && t.symbol.toUpperCase() === a.symbol.toUpperCase() &&
    (a.address ? (t.contractAddress || "").toLowerCase() === a.address.toLowerCase() : !t.contractAddress)) || null;
}

export async function nearSupportedIds(assets) {
  const list = await tokens();
  return new Set(assets.filter((a) => match(list, a)).map((a) => a.id));
}

// USD prices from NEAR Intents' token list: fallback market price if CoinGecko is unreachable
export async function nearPrices(assets) {
  const list = await tokens();
  const out = {};
  for (const a of assets) { const t = match(list, a); if (t && t.price > 0) out[a.id] = t.price; }
  return out;
}

export const toBase = (amount, dec) => {
  const [i, f = ""] = String(amount).split(".");
  return BigInt(i || "0") * 10n ** BigInt(dec) + BigInt((f + "0".repeat(dec)).slice(0, dec) || "0");
};
const to1e8 = (v, dec) => String((BigInt(v) * 10n ** 8n) / 10n ** BigInt(dec));
const DEPOSIT_MINUTES = 30;

// When there's no recipient address in the preview, a placeholder address on the destination chain is used, so the price
// matches a real swap including the withdrawal fee to the destination chain (the delivery price to NEAR's own account didn't include it).
// The addresses were derived from the hash of a fixed string: nobody holds their keys, they're for pricing only.
const EVM_PH = "0xCfaD270c9a0B9a4757E9D8C7C2c0d51bfE8F270D"; // NEAR rejects 0x…dEaD
const PLACEHOLDER = {
  ETH: EVM_PH, BSC: EVM_PH, BASE: EVM_PH, AVAX: EVM_PH, ARB: EVM_PH, HOOD: EVM_PH, HYPE: EVM_PH,
  BTC: "bc1qg3g8m2uwewjv5t0x2ggtv9p05glzf3kueeggef",
  SOL: "Fh79eDo3NvuDUDDyV9ujBg8SjBT2CCpTf8CUucMKQuo3",
  TRON: "TBTnXud52DJ3GAD7eR2P7BDVkzUGZJMi7h",
  LTC: "ltc1q2ajhw2zvax45rytuycfhhzfjt47xstlvzrt48d",
  DOGE: "DD7CstekbsJRooWisoy4jAGfyTf1ZHtaLd",
  BCH: "bitcoincash:qptk2aegfn56ksv30snpx7ufxfwhc6p0as20tk9fqh",
  ZEC: "t1RqiLy8FGnBjsSP25endKDCzLz7o55FB9f",
  XRP: "r3yfLd5fJTQ9GoL39DyWBQfnaKv5NBMK6k",
};

function request({ fa, ta, amount, dest, refundAddr, slippageBps, dry, confidential, appFee }) {
  return {
    dry,
    swapType: "EXACT_INPUT",
    slippageTolerance: slippageBps,
    originAsset: fa.assetId,
    depositType: "ORIGIN_CHAIN",
    destinationAsset: ta.assetId,
    amount: toBase(amount, fa.decimals).toString(),
    // If there's no address in the preview, NEAR's own account is used (so address validation passes); a real swap always uses the user's address
    recipient: dest || "intents.near",
    recipientType: dest ? "DESTINATION_CHAIN" : "INTENTS",
    refundTo: refundAddr || "intents.near",
    refundType: refundAddr ? "ORIGIN_CHAIN" : "INTENTS",
    deadline: new Date(Date.now() + DEPOSIT_MINUTES * 60_000).toISOString(),
    referral: "merit",
    // Confidential Intents: the swap settles in NEAR's private layer, so public explorers can't link the deposit to the payout.
    // Both transactions are still public on their own chains.
    ...(confidential ? { confidentiality: "basic" } : {}),
    // Integrator fee (API only, never on meritswap.com): 1Click pays it to the integrator's NEAR address.
    // appFee.bps is the value sent to 1Click, which keeps its own share of it (see engine.js nearFeeBps).
    ...(appFee ? { appFees: [{ recipient: appFee.recipient, fee: appFee.bps }] } : {}),
  };
}

// Common quote format (the UI works in 1e8 units like THORChain)
export async function nearQuote({ from, to, amount, dest, slippageBps, confidential, appFee }) {
  const list = await tokens();
  const fa = match(list, from), ta = match(list, to);
  if (!fa || !ta) { const e = new Error("Pair not supported on NEAR Intents"); e.unsupported = true; throw e; }
  try {
    const ph = dest || PLACEHOLDER[to.chain];
    let res;
    try { res = await call("/v0/quote", request({ fa, ta, amount, dest: ph, slippageBps, dry: true, confidential, appFee })); }
    catch (e) {
      // If the placeholder isn't accepted, fall back to the old method (delivery price inside NEAR)
      if (!dest && ph && /recipient/i.test(e.message || "")) res = await call("/v0/quote", request({ fa, ta, amount, slippageBps, dry: true, confidential, appFee }));
      else throw e;
    }
    const q = res.quote;
    return {
      source: "near",
      expected_amount_out: to1e8(q.amountOut, ta.decimals),
      fees: null, // fees are included in the rate
      total_swap_seconds: q.timeEstimate,
      amountInUsd: Number(q.amountInUsd) || 0,
      amountOutUsd: Number(q.amountOutUsd) || 0,
      // The integrator's share of an app fee as 1Click reports it (1Click keeps the rest)
      ...(appFee ? { appFeeShareBps: Number(res.quoteRequest?.appFees?.[0]?.fee) || Math.floor(appFee.bps / 2) } : {}),
    };
  } catch (e) {
    // "Amount is too low for bridge, try at least 6400" -> minimum
    const m = /at least (\d+)/i.exec(e.message || "");
    if (m) return { source: "near", belowMinOnly: true, recommended_min_amount_in: to1e8(m[1], fa.decimals) };
    if (/recipient is not valid/i.test(e.message || "")) throw new Error("That recipient address isn't valid for this chain.");
    throw e;
  }
}

// The fees 1Click echoes back must be exactly the ones asked for: none on meritswap.com, or the one integrator fee
// requested through the API. 1Click echoes the integrator's share, which is half the fee sent (or the whole fee).
function feesMatch(list, appFee) {
  if (!appFee) return list.length === 0;
  if (list.length !== 1) return false;
  const f = Number(list[0]?.fee), b = appFee.bps;
  return list[0]?.recipient === appFee.recipient && Number.isInteger(f) && [Math.floor(b / 2), Math.ceil(b / 2), b].includes(f);
}

// Real quote: generates a deposit address. If the swap fails (price, time), the funds go back to refundAddr.
export async function nearOpen({ from, to, amount, dest, refundAddr, slippageBps, confidential, appFee }) {
  const list = await tokens();
  const fa = match(list, from), ta = match(list, to);
  if (!fa || !ta) throw new Error("Pair not supported on NEAR Intents");
  const res = await call("/v0/quote", request({ fa, ta, amount, dest, refundAddr, slippageBps, dry: false, confidential, appFee }));
  const q = res.quote;
  if (!q.depositAddress) throw new Error("NEAR Intents didn't return a deposit address. Try again.");
  // Was the quote issued for our recipient/refund address?
  const qr0 = res.quoteRequest || {};
  // Fail closed: every field must be echoed back and match what we asked for.
  if (qr0.recipient !== dest || qr0.refundTo !== (refundAddr || "intents.near")
    || qr0.originAsset !== fa.assetId || qr0.destinationAsset !== ta.assetId)
    throw new Error("Security check failed: the quote doesn't match your addresses. Nothing was sent.");
  // If a private swap was requested, the quote must be private too (it must not silently fall back to a public swap).
  // Fails closed: a missing confidentiality field is a failure, not a pass.
  if (confidential && qr0.confidentiality !== "basic")
    throw new Error("NEAR didn't confirm the confidential route. Nothing was sent. Try again.");
  // The swap terms must be the ones we asked for: same amount, same slippage, a normal exact-input swap, and
  // refunds/payouts on the chains we chose. A larger slippage would let the swap pay much less than shown.
  if (qr0.swapType !== "EXACT_INPUT" || String(qr0.amount) !== toBase(amount, fa.decimals).toString()
    || Number(qr0.slippageTolerance) !== Number(slippageBps) || qr0.depositType !== "ORIGIN_CHAIN"
    || qr0.recipientType !== "DESTINATION_CHAIN" || qr0.refundType !== (refundAddr ? "ORIGIN_CHAIN" : "INTENTS")
    || !Array.isArray(qr0.appFees) || !feesMatch(qr0.appFees, appFee))
    throw new Error("Security check failed: the swap terms don't match what you confirmed. Nothing was sent.");
  // The guaranteed minimum must fit the slippage the user set (fail closed if NEAR doesn't say)
  const minOut = Number(q.minAmountOut), out = Number(q.amountOut);
  if (!(out > 0) || !(minOut > 0) || minOut < out * (1 - slippageBps / 10000) * 0.999)
    throw new Error("Security check failed: the swap's minimum payout is lower than you set. Nothing was sent.");
  const toDataURL = qrDataUrl;
  const qr = await toDataURL(q.depositAddress, { margin: 1, width: 240 });
  const now = Date.now();
  const deadline = Date.parse(q.deadline || "") || now + DEPOSIT_MINUTES * 60_000;
  return {
    source: "near",
    id: q.depositAddress,
    address: q.depositAddress,
    memo: q.depositMemo || "",
    amount: q.amountInFormatted,
    qr,
    expiresAt: Math.min(deadline, now + DEPOSIT_MINUTES * 60_000),
    createdAt: now,
    expectedOut: Number(q.amountOutFormatted),
  };
}

// NEAR Confidential quote for the Private tab (same format as the Houdini quote)
export async function nearPrivQuote({ from, to, amount, slippageBps }) {
  const q = await nearQuote({ from, to, amount, slippageBps, confidential: true });
  if (q.belowMinOnly) throw Object.assign(new Error(`Minimum for NEAR Confidential is ${+(Number(q.recommended_min_amount_in) / 1e8).toPrecision(6)} ${from.symbol}.`), { min: Number(q.recommended_min_amount_in) / 1e8 });
  const out = Number(q.expected_amount_out) / 1e8;
  if (!(out > 0)) throw new Error("No confidential route for this amount right now.");
  return { source: "nearc", amountIn: Number(amount), amountOut: out, amountOutUsd: q.amountOutUsd || 0, seconds: Number(q.total_swap_seconds) || 60, minutes: Math.max(1, Math.ceil((Number(q.total_swap_seconds) || 60) / 60)), markupPct: 0, at: Date.now() };
}

// Status -> the { status, type, in, out, explorer } format the UI expects; null if no deposit
export async function nearStatus(depositAddress, depositMemo) {
  const qs = new URLSearchParams({ depositAddress });
  if (depositMemo) qs.set("depositMemo", depositMemo);
  const st = await call(`/v0/status?${qs}`);
  if (!st || st.status === "PENDING_DEPOSIT") return null;
  const d = st.swapDetails || {};
  const done = st.status === "SUCCESS";
  const refund = st.status === "REFUNDED" || st.status === "FAILED";
  const outTx = d.destinationChainTxHashes?.[0];
  const inTx = d.originChainTxHashes?.[0];
  return {
    status: done ? "success" : refund ? "refund" : "pending",
    type: refund ? "refund" : "swap",
    in: [{ txID: inTx?.hash || "" }],
    out: [{ txID: outTx?.hash || "" }],
    explorer: `https://explorer.near-intents.org/transactions/${encodeURIComponent(depositAddress)}`,
    // Less than the quoted amount arrived: the swap doesn't start
    partial: st.status === "INCOMPLETE_DEPOSIT",
    arrived: Number(d.depositedAmountFormatted) || 0,
    refunded: Number(d.refundedAmountFormatted) || 0,
    outAmount: d.amountOutFormatted ? Number(d.amountOutFormatted) : undefined,
  };
}

// ---------- Pay link: the recipient gets the EXACT amount (EXACT_OUTPUT) ----------
// NEAR blockchain name → MeritSwap chain code (for address validation)
export const NEAR_CHAIN = Object.fromEntries(Object.entries(CHAIN).map(([k, v]) => [v, k]));
// Coins selectable in a pay link: only known, liquid symbols from NEAR's list (no risk of fake/look-alike tokens)
const PAY_ORDER = ["BTC", "ETH", "USDC", "USDT", "SOL", "BNB", "XRP", "ZEC", "DOGE", "LTC", "TRX", "AVAX", "BCH", "WBTC"];
const PAY_SYMBOLS = new Set(PAY_ORDER);
export async function payTokens() {
  const list = await tokens();
  return list.filter((t) => NEAR_CHAIN[t.blockchain] && PAY_SYMBOLS.has(String(t.symbol).toUpperCase()))
    .map((t) => ({ ...t, chain: NEAR_CHAIN[t.blockchain] }))
    .sort((a, b) => PAY_ORDER.indexOf(a.symbol.toUpperCase()) - PAY_ORDER.indexOf(b.symbol.toUpperCase()) || a.blockchain.localeCompare(b.blockchain));
}

function payRequest({ fa, ta, amountOut, to, refundAddr, dry }) {
  return {
    dry, swapType: "EXACT_OUTPUT", slippageTolerance: 100,
    originAsset: fa.assetId, depositType: "ORIGIN_CHAIN", destinationAsset: ta.assetId,
    amount: toBase(amountOut, ta.decimals).toString(),
    recipient: to, recipientType: "DESTINATION_CHAIN",
    refundTo: refundAddr || "intents.near", refundType: refundAddr ? "ORIGIN_CHAIN" : "INTENTS",
    deadline: new Date(Date.now() + DEPOSIT_MINUTES * 60_000).toISOString(),
    referral: "merit",
  };
}

// Preview: how much `fa` must be sent for `amountOut` to reach the recipient
export async function payQuote({ fa, ta, amountOut, to }) {
  const res = await call("/v0/quote", payRequest({ fa, ta, amountOut, to, dry: true }));
  const q = res.quote || {};
  return { amountIn: Number(q.amountInFormatted), amountOut: Number(q.amountOutFormatted), seconds: q.timeEstimate, inUsd: Number(q.amountInUsd) || 0 };
}

// Real payment: deposit address. Every field is checked; if anything doesn't match, nothing is shown.
export async function payOpen({ fa, ta, amountOut, to, refundAddr }) {
  const res = await call("/v0/quote", payRequest({ fa, ta, amountOut, to, refundAddr, dry: false }));
  const q = res.quote || {}, r = res.quoteRequest || {};
  const fail = (what) => { throw new Error(`Security check failed: ${what}. Nothing was sent.`); };
  // Fail closed: every field must be echoed back and match what we asked for.
  if (r.recipient !== to) fail("the recipient doesn't match the payment link");
  if (r.refundTo !== (refundAddr || "intents.near")) fail("the refund address doesn't match yours");
  if (r.destinationAsset !== ta.assetId) fail("the coin being paid doesn't match the link");
  if (r.originAsset !== fa.assetId) fail("the coin you pay with doesn't match");
  if (r.swapType !== "EXACT_OUTPUT" || String(r.amount) !== toBase(amountOut, ta.decimals).toString()) fail("the payment terms don't match the link");
  if (r.recipientType !== "DESTINATION_CHAIN" || r.refundType !== (refundAddr ? "ORIGIN_CHAIN" : "INTENTS")) fail("the payment terms don't match the link");
  if (!Array.isArray(r.appFees) || r.appFees.length > 0) fail("the payment adds an unexpected fee");
  if (BigInt(q.amountOut || 0) < toBase(amountOut, ta.decimals)) fail("the amount the recipient gets is lower than requested");
  if (!q.depositAddress) throw new Error("NEAR Intents didn't return a deposit address. Try again.");
  const toDataURL = qrDataUrl;
  const now = Date.now();
  return {
    address: q.depositAddress, memo: q.depositMemo || "",
    amountIn: q.amountInFormatted, qr: await toDataURL(q.depositAddress, { margin: 1, width: 240 }),
    expiresAt: Math.min(Date.parse(q.deadline || "") || now + DEPOSIT_MINUTES * 60_000, now + DEPOSIT_MINUTES * 60_000),
  };
}
