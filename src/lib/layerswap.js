import { sameAddr } from "./address";
import { CONFIG } from "../config";
import { qrDataUrl } from "./qr";

// Layerswap (v2 API): a bridge with deposit addresses. The user sends the amount to the address Layerswap provides,
// and Layerswap pays the recipient on the destination chain from its own liquidity. Requests go through the /api/layerswap proxy
// (the key is added there). Tested live (2026-12-03): with a deposit address only moving the same asset across chains
// works (BTC ⇄ WBTC, ETH between L2s, USDC/USDT across chains). Swaps like BTC → ETH return
// "QUOTE_REQUIRES_NO_DEPOSIT_ADDRESS" (they need a wallet), so they don't appear in MeritSwap.
const API = CONFIG.LAYERSWAP_API;

async function call(path, body) {
  const r = await fetch(`${API}/${path}`, body
    ? { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify(body) }
    : undefined);
  const j = await r.json().catch(() => ({}));
  if (!r.ok || j.error) {
    const e = j.error || {};
    throw Object.assign(new Error(e.message || j.message || `Layerswap request failed (${r.status})`), { status: r.status, code: e.code });
  }
  return j.data;
}

// MeritSwap chain code → Layerswap network name
const NET = { BTC: "BITCOIN_MAINNET", ETH: "ETHEREUM_MAINNET", ARB: "ARBITRUM_MAINNET", BASE: "BASE_MAINNET", BSC: "BSC_MAINNET", AVAX: "AVAX_MAINNET", SOL: "SOLANA_MAINNET" };

let netsPromise = null;
function networks() {
  if (!netsPromise) netsPromise = call("api/v2/networks").catch((e) => { netsPromise = null; throw e; });
  return netsPromise;
}

// Networks MeritSwap uses, with only the fields used here (engine.js snapshot); restored with layerswapSeed on the server
export async function layerswapNetworksSlim() {
  const names = new Set(Object.values(NET));
  return (await networks()).filter((n) => names.has(n.name))
    .map((n) => ({ name: n.name, tokens: (n.tokens || []).map((t) => ({ symbol: t.symbol, contract: t.contract || null, decimals: t.decimals })) }));
}
export function layerswapSeed(list) { if (Array.isArray(list)) netsPromise = Promise.resolve(list); }

// Same network + same contract (native coin: no contract and the network's own symbol). The symbol alone isn't enough.
function match(nets, a) {
  const net = nets.find((n) => n.name === NET[a.chain]);
  if (!net) return null;
  const t = (net.tokens || []).find((t) => (a.address
    ? (t.contract || "").toLowerCase() === a.address.toLowerCase()
    : !t.contract && t.symbol.toUpperCase() === a.symbol.toUpperCase()));
  return t ? { network: net.name, token: t.symbol, decimals: t.decimals } : null;
}

export async function layerswapSupportedIds(assets) {
  const nets = await networks();
  return new Set(assets.filter((a) => match(nets, a)).map((a) => a.id));
}

// Destinations reachable from a source with a deposit address ("network|symbol"), queried once per source
const destCache = new Map();
function destinations(src) {
  const k = `${src.network}|${src.token}`;
  if (!destCache.has(k)) {
    const qs = new URLSearchParams({ source_network: src.network, source_token: src.token, include_swaps: "true", include_swaps_via_deposit_address: "true" });
    destCache.set(k, call(`api/v2/destinations?${qs}`).then((list) => {
      const s = new Set();
      for (const n of list || []) for (const t of n.tokens || []) s.add(`${n.name}|${t.symbol}`);
      return s;
    }).catch((e) => { destCache.delete(k); throw e; }));
  }
  return destCache.get(k);
}

// In the browser only the pair's two tokens are asked for ("?only=", trimmed by the /api/layerswap proxy): a few
// hundred bytes instead of every network's token list, which would otherwise load with every page view
const pairNets = new Map();
const tokKey = (a) => { const n = NET[a?.chain]; return n && `${n}~${a.address ? String(a.address).toLowerCase() : "native." + String(a.symbol || "").toUpperCase()}`; };
function networksFor(from, to) {
  const want = [tokKey(from), tokKey(to)];
  // Same format the proxy accepts; anything else can't be on Layerswap's list anyway
  if (!want.every((w) => w && /^[A-Z0-9_]{3,40}~(?:native\.[A-Z0-9.]{1,20}|0x[0-9a-f]{40}|[0-9a-z]{32,44})$/.test(w))) return Promise.resolve([]);
  const k = [...new Set(want)].sort().join(",");
  if (!pairNets.has(k)) pairNets.set(k, call(`api/v2/networks?only=${encodeURIComponent(k)}`).catch((e) => { pairNets.delete(k); throw e; }));
  return pairNets.get(k);
}

// Is this pair possible with a deposit address? (false until the source list arrives)
export async function layerswapPair(from, to) {
  // The server already holds the full list (seeded from the API snapshot); the browser asks for this pair only
  const nets = netsPromise ? await netsPromise : await networksFor(from, to);
  const f = match(nets, from), t = match(nets, to);
  if (!f || !t || f.network === t.network) return null;
  const set = await destinations(f);
  return set.has(`${t.network}|${t.token}`) ? { f, t } : null;
}

const to1e8 = (v) => String(Math.floor(Number(v) * 1e8));
const slip = (bps) => String(Math.max(1, Number(bps) || 100) / 10000);

function friendly(e) {
  const c = e.code || "";
  if (c === "QUOTE_REQUIRES_NO_DEPOSIT_ADDRESS" || c === "ROUTE_NOT_FOUND_ERROR") return Object.assign(new Error("No Layerswap route for this pair"), { unsupported: true });
  return e;
}

// Limits (min/max) are a separate endpoint; if the quote is out of range the UI gets "Minimum …" / "Maximum …"
async function limits(f, t) {
  const qs = new URLSearchParams({ source_network: f.network, source_token: f.token, destination_network: t.network, destination_token: t.token, use_deposit_address: "true" });
  return call(`api/v2/limits?${qs}`);
}

// Integrator fee (public API only): taken from the amount sent and paid by Layerswap to the app's address on Base.
const feeBody = (appFee) => (appFee ? { integrator_fee_splits: [{ recipient: appFee.recipient, bps: appFee.bps }] } : {});
// Layerswap's answer must carry exactly the fee asked for: one recipient at that rate, or none. Returns a reason or "".
function feeProblem(o, appFee) {
  const list = (Array.isArray(o?.integrator_fee_splits) ? o.integrator_fee_splits : []).filter((x) => Number(x?.bps) !== 0);
  if (!appFee) return list.length || Number(o?.integrator_fee_bps) > 0 || Number(o?.integrator_fee) > 0 ? "carries a fee MeritSwap didn't ask for" : "";
  return list.length === 1 && Number(list[0].bps) === appFee.bps && Number(o.integrator_fee_bps) === appFee.bps && sameAddr(list[0].recipient, appFee.recipient) ? "" : "doesn't carry the integrator fee that was asked for";
}

export async function layerswapQuote({ from, to, amount, slippageBps, appFee = null }) {
  const p = await layerswapPair(from, to);
  if (!p) { const e = new Error("No Layerswap route for this pair"); e.unsupported = true; throw e; }
  const { f, t } = p;
  const qs = new URLSearchParams({
    source_network: f.network, source_token: f.token, destination_network: t.network, destination_token: t.token,
    amount: String(amount), use_deposit_address: "true", slippage: slip(slippageBps),
  });
  let d;
  try {
    // Only the POST form of the quote takes an integrator fee
    d = appFee ? await call("api/v2/quote", {
      source_network: f.network, source_token: f.token, destination_network: t.network, destination_token: t.token,
      amount: Number(amount), use_deposit_address: true, refuel: false, slippage: slip(slippageBps), ...feeBody(appFee),
    }) : await call(`api/v2/quote?${qs}`);
  }
  catch (e) {
    if (e.code === "LESS_THAN_MIN_ERROR" || e.code === "GREATER_THAN_MAX_ERROR") {
      const l = await limits(f, t).catch(() => null);
      if (e.code === "LESS_THAN_MIN_ERROR" && l?.min_amount > 0) return { source: "layerswap", belowMinOnly: true, recommended_min_amount_in: to1e8(l.min_amount) };
      if (l?.max_amount > 0) throw Object.assign(new Error(`Maximum on Layerswap right now is ${Number(l.max_amount.toPrecision(6))} ${from.symbol}`), { max: Number(to1e8(l.max_amount)) });
    }
    throw friendly(e);
  }
  const q = d?.quote;
  if (!(q?.receive_amount > 0)) throw new Error("Layerswap returned no price.");
  const problem = feeProblem(q, appFee);
  if (problem) throw new Error(`Layerswap returned a quote that ${problem}.`);
  const [h = 0, m = 0, s = 0] = String(q.avg_completion_time || "").split(":").map(Number);
  return {
    source: "layerswap",
    expected_amount_out: to1e8(q.receive_amount),
    min_out: Number(q.min_receive_amount) || 0,
    fees: null, // fees are included in the rate
    total_swap_seconds: Math.round(h * 3600 + m * 60 + s) || 0,
    amountInUsd: 0,
    amountOutUsd: 0,
  };
}

// Real swap: Layerswap provides a deposit address for this swap. If the swap fails, the funds go back to the refund address.
export async function layerswapOpen({ from, to, amount, dest, refundAddr, slippageBps, appFee = null }) {
  if (!dest || !refundAddr) throw new Error("Recipient and refund addresses are required.");
  const p = await layerswapPair(from, to);
  if (!p) throw new Error("No Layerswap route for this pair");
  const { f, t } = p;
  let d;
  try {
    d = await call("api/v2/swaps", {
      source_network: f.network, source_token: f.token, destination_network: t.network, destination_token: t.token,
      amount: Number(amount), destination_address: dest, refund_address: refundAddr,
      use_deposit_address: true, use_new_deposit_address: true, refuel: false,
      slippage: slip(slippageBps), reference_id: CONFIG.CLIENT_ID, ...feeBody(appFee),
    });
  } catch (e) { throw friendly(e); }
  const sw = d?.swap || {}, q = d?.quote || {};
  const act = (d?.deposit_actions || []).find((a) => a.to_address) || {};
  // Security: is the swap for the recipient, networks and amount we asked for?
  if (!sameAddr(sw.destination_address, dest)) throw new Error("Security check failed: the swap's recipient doesn't match yours. Nothing was sent.");
  if (sw.source_network?.name !== f.network || sw.destination_network?.name !== t.network) throw new Error("Security check failed: the swap's networks don't match. Nothing was sent.");
  const fee = feeProblem(sw, appFee) || feeProblem(q, appFee);
  if (fee) throw new Error(`Security check failed: the swap ${fee}. Nothing was sent.`);
  // Payout token: same symbol, and for a token the same contract (a symbol alone can be reused by another token)
  const dtok = sw.destination_token || {}, dt = dtok.symbol ?? (typeof sw.destination_token === "string" ? sw.destination_token : "");
  const dc = String(dtok.contract || "").toLowerCase(), wantC = String(to.address || "").toLowerCase();
  if (!dt || dt !== t.token || (wantC ? dc !== wantC : !!dc)) throw new Error("Security check failed: the swap's payout token doesn't match. Nothing was sent.");
  if (!act.network?.name || act.network.name !== f.network) throw new Error("Security check failed: the deposit network doesn't match. Nothing was sent.");
  if (!act.token?.symbol || act.token.symbol !== f.token) throw new Error("Security check failed: the deposit token doesn't match. Nothing was sent.");
  const want = Number(amount), got = Number(act.amount ?? sw.requested_amount);
  if (!(got > 0) || Math.abs(got - want) > want * 1e-6) throw new Error("Security check failed: the deposit amount doesn't match. Nothing was sent.");
  if (!sw.id || !act.to_address) throw new Error("Layerswap didn't return a deposit address. Try again.");
  const toDataURL = qrDataUrl;
  const qr = await toDataURL(act.to_address, { margin: 1, width: 240 });
  const now = Date.now();
  return {
    source: "layerswap",
    id: sw.id,
    address: act.to_address,
    amount: String(amount),
    qr,
    // Layerswap keeps a swap open for 6 hours; for price freshness it's shown to the user for 30 min
    expiresAt: now + 30 * 60_000,
    createdAt: now,
    expectedOut: Number(q.receive_amount) || 0,
    minOut: Number(q.min_receive_amount) || 0,
  };
}

// Status → { status, type, in, out, explorer, outAmount }; null if no deposit was seen
export async function layerswapStatus(id) {
  const d = await call(`api/v2/swaps/${encodeURIComponent(id)}?exclude_deposit_actions=true`);
  const sw = d?.swap || {};
  const txs = sw.transactions || [];
  const tx = (type) => txs.find((x) => x.type === type) || null;
  const input = tx("input"), output = tx("output"), refund = tx("refund");
  const explorer = `https://layerswap.io/explorer/${encodeURIComponent(input?.transaction_hash || sw.destination_address || "")}`;
  const base = { in: [{ txID: input?.transaction_hash || "" }], explorer };
  switch (sw.status) {
    case "completed": return { ...base, status: "success", type: "swap", out: [{ txID: output?.transaction_hash || "" }], outAmount: output?.amount > 0 ? Number(output.amount) : undefined };
    case "refunded": return { ...base, status: "refund", type: "refund", out: [{ txID: refund?.transaction_hash || "" }] };
    case "failed": case "pending_refund": return { ...base, status: "pending", type: "refund", out: [{ txID: "" }] };
    case "ls_transfer_pending": return { ...base, status: "pending", type: "swap", out: [{ txID: "" }] };
    default: return input ? { ...base, status: "pending", type: "swap", out: [{ txID: "" }] } : null;
  }
}
