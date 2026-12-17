import { sameAddr } from "./address";
import { CONFIG } from "../config";
import { qrDataUrl } from "./qr";

// BOB Gateway: native BTC → EVM tokens (wallet-free). The user sends BTC to the address Gateway provides,
// Gateway's solvers pay the token to the recipient address. Requests go through the /api/bob proxy (the key is added there if set).
const PROXY = CONFIG.BOB_API;
const DIRECT = "https://gateway-api-mainnet.gobob.xyz";
const ZERO = "0x0000000000000000000000000000000000000000";

// Our own proxy first (the key is added there: integrator pricing + swaps count in stats).
// If BOB's firewall blocks the proxy (403), this session goes to BOB directly from the browser.
// 451: BOB is closed in the user's country (BOB's rule) — then no path is tried and the route is hidden.
let viaProxy = true;
async function call(path, body, extra = {}) {
  const opts = body ? { method: "POST", headers: { "content-type": "application/json", ...extra }, body: JSON.stringify(body) } : undefined;
  let r = null;
  if (viaProxy) {
    try { r = await fetch(`${PROXY}/${path}`, opts); } catch { r = null; }
    if (r && r.status === 451) throw Object.assign(new Error("BOB Gateway is not available in your region."), { status: 451, unsupported: true, region: true });
    if (!r || r.status === 403) { viaProxy = false; r = null; }
  }
  if (!r) r = await fetch(`${DIRECT}/${path}`, opts);
  const j = await r.json().catch(() => ({}));
  if (!r.ok) throw Object.assign(new Error(j.message || j.error || j.code || (r.status === 403 ? "BOB Gateway is not reachable from this network" : `BOB Gateway request failed (${r.status})`)), { status: r.status, code: j.code, details: j.details });
  return j;
}

// BOB chain name → MeritSwap chain code
const CHAIN = { ethereum: "ETH", base: "BASE", bsc: "BSC", arbitrum: "ARB", avalanche: "AVAX" };
const BOB_CHAIN = Object.fromEntries(Object.entries(CHAIN).map(([k, v]) => [v, k]));

let routesPromise = null;
// Routes out of Bitcoin: a set keyed "ETH|0xaddress" (0x000…0 for the native coin)
function routes() {
  if (!routesPromise) {
    routesPromise = call("v4/get-routes").then((list) => {
      const set = new Set();
      for (const r of Array.isArray(list) ? list : []) {
        if (r.srcChain !== "bitcoin" || (r.srcToken || "").toLowerCase() !== ZERO) continue;
        const c = CHAIN[r.dstChain];
        if (c) set.add(`${c}|${(r.dstToken || "").toLowerCase()}`);
      }
      return set;
    }).catch((e) => { routesPromise = null; throw e; });
  }
  return routesPromise;
}

// Stored as a list (engine.js snapshot); restored with bobSeed on the server
export const bobRouteList = async () => [...(await routes())];
export function bobSeed(list) { if (Array.isArray(list)) routesPromise = Promise.resolve(new Set(list)); }

const tokenOf = (a) => (a.address ? a.address.toLowerCase() : ZERO);
const supported = (set, a) => !!BOB_CHAIN[a.chain] && set.has(`${a.chain}|${tokenOf(a)}`);

export async function bobSupportedIds(assets) {
  const set = await routes();
  if (!set.size) return new Set();
  return new Set(assets.filter((a) => a.chain !== "BTC" && supported(set, a)).map((a) => a.id));
}

// Token decimals: known ones are fixed, the rest are derived from the quote's USD value
const KNOWN_DEC = { USDC: 6, USDT: 6, WBTC: 8, CBBTC: 8, ETH: 18, AVAX: 18, BNB: 18, DAI: 18 };
function decimalsOf(to, raw, usd) {
  if (to.chain === "BSC" && /^(USDC|USDT)$/i.test(to.symbol)) return 18;
  const k = KNOWN_DEC[String(to.symbol).toUpperCase()];
  if (k != null) return k;
  if (usd > 0 && to.priceUSD > 0) return Math.round(Math.log10(Number(raw) * to.priceUSD / usd));
  return null;
}
const to1e8 = (v, dec) => String((BigInt(v) * 10n ** 8n) / 10n ** BigInt(dec));
const sats = (amount) => {
  const [i, f = ""] = String(amount).split(".");
  return (BigInt(i || "0") * 100000000n + BigInt((f + "00000000").slice(0, 8) || "0")).toString();
};

// Placeholder when there's no recipient address in the preview (price only)
const PLACEHOLDER_EVM = "0x000000000000000000000000000000000000dEaD";
const PLACEHOLDER_BTC = "bc1qg3g8m2uwewjv5t0x2ggtv9p05glzf3kueeggef";

function params({ to, amount, dest, refundAddr, slippageBps, appFee = null }) {
  const q = new URLSearchParams({
    srcChain: "bitcoin", dstChain: BOB_CHAIN[to.chain],
    srcToken: ZERO, dstToken: to.address || ZERO,
    amount: sats(amount), recipient: dest || PLACEHOLDER_EVM,
    refundAddress: refundAddr || PLACEHOLDER_BTC,
  });
  if (slippageBps) q.set("slippage", String(slippageBps));
  // Integrator fee (API only): BOB pays it to this EVM address, in USDT on Ethereum
  if (appFee) q.set("affiliates", `${appFee.recipient}:${appFee.bps}`);
  return q;
}

// Integrator fee check. With a fee: the signed quote pays exactly one affiliate, the caller's address, about fee_bps of
// the BTC sent. Without one: no affiliate is paid anything. Anything we can't read fails closed.
function checkAffiliates(o, appFee, amount) {
  const list = Array.isArray(o?.affiliates) ? o.affiliates : [];
  const paid = list.filter((a) => { try { return BigInt(a?.fee?.amount ?? 0) > 0n; } catch { return true; } });
  if (!appFee) {
    if (paid.length) throw new Error("Security check failed: the quote carries a fee we didn't ask for. Nothing was sent.");
    return;
  }
  const bad = () => new Error("Security check failed: the quote doesn't carry the integrator fee as asked. Nothing was sent.");
  if (list.length !== 1 || !sameAddr(list[0]?.address, appFee.recipient)) throw bad();
  const f = list[0].fee || {};
  let feeAmt;
  try { feeAmt = BigInt(f.amount); } catch { throw bad(); }
  let ratio;
  if (String(f.chain || "").toLowerCase() === "bitcoin") {
    // Shown in sats: compare with fee_bps of the BTC sent
    const want = (BigInt(sats(amount)) * BigInt(appFee.bps)) / 10000n;
    ratio = want > 0n ? Number(feeAmt) / Number(want) : 0;
  } else {
    // Shown in another token: compare its USD value with fee_bps of the BTC sent
    const usdIn = Number(o.inputAmount?.usd), usdFee = Number(f.usd);
    ratio = usdIn > 0 && usdFee > 0 ? usdFee / ((usdIn * appFee.bps) / 10000) : 0;
  }
  if (!(ratio > 0.97 && ratio < 1.03)) throw bad();
}

function friendly(e) {
  const m = e.message || "";
  // Solvers' current upper limit (satoshi): {"code":"EXCEEDED_LIMIT","details":{"limit":"74854463"}}
  if (e.code === "EXCEEDED_LIMIT" || /exceeds current limit/i.test(m)) {
    const lim = Number(e.details?.limit || (m.match(/limit of (\d+)/) || [])[1]);
    if (lim > 0) return Object.assign(new Error(`Maximum on BOB Gateway right now is ${Math.floor(lim / 1e4) / 1e4} BTC`), { max: lim });
  }
  if (/too small|below.*min|minimum/i.test(m)) return Object.assign(new Error(m), { belowMin: true });
  if (/no route|not supported|unsupported/i.test(m)) return Object.assign(new Error("No BOB Gateway route for this pair"), { unsupported: true });
  if (/liquidity|insufficient/i.test(m)) return new Error("Not enough liquidity on BOB Gateway for this amount.");
  return e;
}

function read(q, to) {
  const o = q?.onramp;
  if (!o?.outputAmount?.amount) throw new Error("BOB Gateway returned no price.");
  const usdOut = Number(o.outputAmount.usd) || 0;
  const dec = decimalsOf(to, o.outputAmount.amount, usdOut);
  if (dec == null || dec < 0 || dec > 30) throw new Error("BOB Gateway price unavailable for this token.");
  return { o, dec, usdOut };
}

export async function bobQuote({ from, to, amount, dest, slippageBps, appFee = null }) {
  if (from.chain !== "BTC" || from.id !== "BTC.BTC") { const e = new Error("BOB Gateway only swaps from native BTC"); e.unsupported = true; throw e; }
  let q;
  try { q = await call(`v4/get-quote?${params({ to, amount, dest, slippageBps, appFee })}`); } catch (e) { throw friendly(e); }
  const { o, dec, usdOut } = read(q, to);
  if (appFee) checkAffiliates(o, appFee, amount);
  return {
    source: "bob",
    expected_amount_out: to1e8(o.outputAmount.amount, dec),
    fees: null, // fees are included in the rate
    total_swap_seconds: Number(o.estimatedTimeInSecs) || 0,
    amountInUsd: Number(o.inputAmount?.usd) || 0,
    amountOutUsd: usdOut,
  };
}

// Real swap: quote → order. Gateway provides a BTC address for each order; the user sends the amount there.
export async function bobOpen({ from, to, amount, dest, refundAddr, slippageBps, appFee = null }) {
  if (!dest || !refundAddr) throw new Error("Recipient and refund addresses are required.");
  let q;
  try { q = await call(`v4/get-quote?${params({ to, amount, dest, refundAddr, slippageBps, appFee })}`); } catch (e) { throw friendly(e); }
  const { o, dec } = read(q, to);
  // Security: is the quote for the recipient/amount we asked for?
  if (!sameAddr(o.recipient, dest)) throw new Error("Security check failed: the quote's recipient doesn't match yours. Nothing was sent.");
  if (String(o.inputAmount?.amount) !== sats(amount)) throw new Error("Security check failed: the quote amount doesn't match. Nothing was sent.");
  checkAffiliates(o, appFee, amount);
  let order;
  // The proxy's mark on this quote (merit_q) lets it seal the order's deposit address to the quote's recipient
  const mark = typeof q?.merit_q === "string" && /^[A-Za-z0-9_-]{24}$/.test(q.merit_q) ? { "x-merit-q": q.merit_q } : {};
  try { order = await call("v4/create-order", { onramp: o }, mark); } catch (e) { throw friendly(e); }
  // API field names are snake_case (order_id, op_return_data); the SDK converts them to camelCase
  const raw = order?.onramp || {};
  const r = { address: raw.address, orderId: raw.order_id || raw.orderId, opReturnData: raw.op_return_data ?? raw.opReturnData };
  if (!r.address || !r.orderId) throw new Error("BOB Gateway didn't return a deposit address. Try again.");
  // An order that requires OP_RETURN can't be paid from an external wallet: never show it
  if (r.opReturnData) throw new Error("This BOB Gateway order needs a wallet that can add OP_RETURN data. Please pick another route.");
  const toDataURL = qrDataUrl;
  const qr = await toDataURL(r.address, { margin: 1, width: 240 });
  const now = Date.now();
  return {
    source: "bob",
    id: r.orderId,
    // MeritSwap's open tag for this order (from the proxy): lets the server count the swap as opened here
    ...(typeof order?.merit_open === "string" && /^[A-Za-z0-9_-]{24}$/.test(order.merit_open) ? { openTag: order.merit_open } : {}),
    // MeritSwap's seal for this deposit address: lets a tracking link opened elsewhere be checked
    ...(typeof order?.merit_seal === "string" && /^[A-Za-z0-9_-]{24}$/.test(order.merit_seal) ? { seal: order.merit_seal } : {}),
    address: r.address,
    amount: String(amount),
    qr,
    // The quote is signed and short-lived: shown to the user for at most 30 min
    expiresAt: now + 30 * 60_000,
    createdAt: now,
    expectedOut: Number(to1e8(o.outputAmount.amount, dec)) / 1e8,
  };
}

// Status: { status, type, in, out, explorer, outAmount }, or null if no payment was seen.
// Status fields are snake_case inside (received_tokens, refunded_tokens, pending_btc_payment)
export async function bobStatus(orderId, to) {
  const j = await call(`v4/get-order/${encodeURIComponent(orderId)}`);
  const s = j?.status || {};
  const explorer = "https://app.gobob.xyz/";
  const inTx = [{ txID: j.srcInfo?.txHash || "" }];
  if (s.success) {
    const t = (s.success.received_tokens || s.success.receivedTokens || [])[0];
    let outAmount;
    if (t?.amount && to) { const dec = decimalsOf(to, t.amount, Number(t.usd) || 0); if (dec != null) outAmount = Number(BigInt(t.amount)) / 10 ** dec; }
    return { status: "success", type: "swap", in: inTx, out: [{ txID: t?.txHash || "" }], explorer, outAmount };
  }
  if (s.refunded) {
    const t = (s.refunded.refunded_tokens || s.refunded.refundedTokens || [])[0];
    return { status: "refund", type: "refund", in: inTx, out: [{ txID: t?.txHash || "" }], explorer };
  }
  if (s.failed) return { status: "refund", type: "refund", in: inTx, out: [{ txID: "" }], explorer };
  const pend = s.inProgress?.pending_btc_payment || s.inProgress?.pendingBtcPayment;
  if (!j.srcInfo?.txHash && !pend) return null;
  return { status: "pending", type: "swap", in: inTx, out: [{ txID: "" }], explorer };
}
