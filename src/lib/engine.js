// MeritSwap swap engine: the route logic behind the public API (/api/v1) and the MCP server.
// It reuses the site's own route modules and checks (deposit.js, guard.js), so a swap opened through the API is
// checked exactly like a swap opened on meritswap.com. It runs in the browser or on the server. On the server, the
// relative /api/... paths these modules call are answered in-process by MeritSwap's proxy (functions/_shared/internal.js).
// This file is part of MeritSwap's open-source core (AGPL-3.0, see LICENSE and ADDITIONAL-TERMS.md).
import { EXTRA_ASSETS } from "../config";
import { fetchAssets, fetchMemolessAssets, fetchInbound, fetchQuote, parseAsset, findSwap, isThorName, thornameActive } from "./thor";
import { mayaPools } from "./maya";
import { nearQuote, nearSupportedIds, nearStatus, tokens, nearSeed } from "./near";
import { relayQuote, relaySupportedIds, relayStatus, relayMetaSlim, relaySeed } from "./relay";
import { bobQuote, bobSupportedIds, bobStatus, bobRouteList, bobSeed } from "./bob";
import { layerswapQuote, layerswapPair, layerswapSupportedIds, layerswapStatus, layerswapNetworksSlim, layerswapSeed } from "./layerswap";
import { riftQuote, riftPair, riftAsset, riftStatus } from "./rift";
import { cfApiQuote, cfApiOpenChannel, cfApiStatus, cfAsset, cfFeeAccount } from "./chainflipapi";
import { openDeposit, isPaused } from "./deposit";
import { isValidAddress } from "./address";

// Routes that give the user a deposit address, so a swap can be opened without a wallet.
// Maya needs a wallet, Houdini and NEAR Confidential belong to Private mode: none are in the API.
export const API_ROUTES = ["thorchain", "near", "relay", "bob", "layerswap", "rift", "chainflip"];
export const ROUTE_NAMES = { thorchain: "THORChain", near: "NEAR Intents", relay: "Relay", bob: "BOB Gateway", layerswap: "Layerswap", rift: "RIFT", chainflip: "Chainflip" };
// Every route except THORChain needs a refund address (THORChain refunds to the address the deposit came from).
export const NEEDS_REFUND = new Set(["near", "relay", "bob", "layerswap", "rift", "chainflip"]);
// RIFT doesn't lock the rate: it fills the order at the best price it finds when the deposit arrives, so the payout
// can be a little above or below amount_out, and min_amount_out is only checked when the swap is opened.
export const UNLOCKED_RATE = new Set(["rift"]);

export const SLIPPAGE = { min: 10, max: 500, default: 100 }; // basis points
const QUOTE_TIMEOUT_MS = 12_000;
const ASSET_RE = /^[A-Z0-9]{2,6}\.[A-Z0-9._]{1,30}(?:-[A-Z0-9]{2,90})?$/;
const AMOUNT_RE = /^(?:0|[1-9]\d{0,11})(?:\.\d{1,18})?$/;

export class ApiError extends Error {
  constructor(status, code, message, extra = {}) {
    super(message);
    this.status = status;
    this.code = code;
    Object.assign(this, extra);
  }
}
const bad = (code, message, extra) => new ApiError(400, code, message, extra);

// ---------- Amounts: decimal strings, never floats, for anything that is compared or signed ----------
// "0.1" -> 10000000n (1e8 units). Extra decimals past the 8th are cut, as the routes do.
export function toE8(amount) {
  const [i, f = ""] = String(amount).split(".");
  return BigInt(i || "0") * 100_000_000n + BigInt((f + "00000000").slice(0, 8));
}
// 10000000n or "10000000" -> "0.1"
export function fromE8(v) {
  let n = BigInt(v);
  const neg = n < 0n;
  if (neg) n = -n;
  const i = n / 100_000_000n, f = String(n % 100_000_000n).padStart(8, "0").replace(/0+$/, "");
  return `${neg ? "-" : ""}${i}${f ? "." + f : ""}`;
}
// Minimum payout after slippage, in 1e8 units (rounded down)
export const minE8 = (e8, bps) => (BigInt(e8) * BigInt(10_000 - bps)) / 10_000n;

// ---------- Validation of public input ----------
export function parseSlippage(v) {
  if (v === undefined || v === null || v === "") return SLIPPAGE.default;
  const n = Number(v);
  if (!Number.isInteger(n) || n < SLIPPAGE.min || n > SLIPPAGE.max) throw bad("invalid_slippage", `slippage_bps must be a whole number from ${SLIPPAGE.min} to ${SLIPPAGE.max}.`);
  return n;
}
export function parseAmount(v) {
  const s = String(v ?? "").trim();
  if (!AMOUNT_RE.test(s) || toE8(s) <= 0n) throw bad("invalid_amount", "amount must be a positive decimal number, for example 0.5.");
  return s;
}
const normId = (v) => String(v ?? "").trim().toUpperCase();

// ---------- Integrator fee (API only) ----------
// An app using the API can add its own fee of up to 1%. The route pays it straight to the app's address; MeritSwap takes
// no share and never holds it. NEAR Intents (to a NEAR account), Relay (to an EVM claim address), THORChain (to a
// THORName, in the swap memo), BOB Gateway (to an EVM address, in USDT on Ethereum), RIFT (in the coin the user receives,
// to an EVM or Bitcoin address on its chain), Chainflip (to the account tied to an EVM address, in USDC) and Layerswap (to
// an EVM address, on Base) carry it.
export const FEE_MAX_BPS = 100;
export const FEE_ROUTES = ["near", "relay", "thorchain", "bob", "rift", "chainflip", "layerswap"];
const FEE_PARAM = { near: "fee_address", relay: "fee_address", thorchain: "fee_thorname", bob: "fee_address", rift: "fee_address", chainflip: "fee_address", layerswap: "fee_address" };
const RIFT_FEE_EVM = new Set(["ETH", "BSC", "ARB", "BASE", "HOOD"]);
// Why a route can't pay this caller's fee (shown in "unavailable")
function feeMissing(route, fee, to) {
  if (!FEE_ROUTES.includes(route)) return "This route can't carry an integrator fee.";
  if (route === "rift" && to.chain === "BTC") return "Give fee_btc_address to use this route with a fee: RIFT pays it in the coin the user receives.";
  if (route === "rift" && !RIFT_FEE_EVM.has(to.chain)) return `RIFT can't pay an integrator fee on ${to.chain}.`;
  if (route === "chainflip" && fee.evm) return fee.chainflipError || "Your fee address has no Chainflip account yet. Register it as the payout address at chainflip-broker.io (free) to earn on this route.";
  return `Give ${FEE_PARAM[route]} to use this route with a fee.`;
}
const NEAR_ACCOUNT_RE = /^(?=.{2,64}$)(?:(?:[a-z\d]+[-_])*[a-z\d]+\.)*(?:[a-z\d]+[-_])*[a-z\d]+$/;
const isNearAccount = (s) => NEAR_ACCOUNT_RE.test(s) || /^[0-9a-f]{64}$/.test(s) || /^0x[0-9a-f]{40}$/.test(s);
const isEvmAddress = (s) => /^0x[0-9a-fA-F]{40}$/.test(s) && !/^0x0{40}$/i.test(s);
// { bps, near, evm, thorname } or null when no fee was asked for.
// address: one EVM address for both NEAR Intents (a 0x NEAR Intents account, managed with the same EVM wallet) and Relay.
// fee_near_account / fee_evm_address, when given, win over it.
export function parseFee({ bps, near, evm, thorname, address, btc }) {
  const has = (v) => v !== undefined && v !== null && String(v).trim() !== "";
  if (!has(bps) || Number(bps) === 0) {
    if (has(near) || has(evm) || has(thorname) || has(address) || has(btc)) throw bad("invalid_fee", "fee_address, fee_near_account, fee_evm_address, fee_btc_address and fee_thorname only apply with a fee_bps above 0.");
    return null;
  }
  const n = Number(bps);
  if (!Number.isInteger(n) || n < 1 || n > FEE_MAX_BPS) throw bad("invalid_fee", `fee_bps must be a whole number from 0 to ${FEE_MAX_BPS} (1%).`);
  const one = has(address) ? String(address).trim() : "";
  if (one && !isEvmAddress(one)) throw bad("invalid_fee", "fee_address must be a 0x EVM address.");
  const nearAcct = has(near) ? String(near).trim().toLowerCase() : one.toLowerCase(), evmAddr = has(evm) ? String(evm).trim() : one;
  if (nearAcct && !isNearAccount(nearAcct)) throw bad("invalid_fee", "fee_near_account must be a NEAR account (name.near, a 64-character implicit account or a 0x address).");
  if (evmAddr && !isEvmAddress(evmAddr)) throw bad("invalid_fee", "fee_evm_address must be a 0x EVM address.");
  const tn = has(thorname) ? String(thorname).trim().toLowerCase() : "";
  if (tn && !isThorName(tn)) throw bad("invalid_fee", "fee_thorname must be a THORName: 1 to 30 letters, digits, + _ or -.");
  const btcAddr = has(btc) ? String(btc).trim() : "";
  if (btcAddr && (btcAddr.length > 66 || !isValidAddress("BTC", btcAddr))) throw bad("invalid_fee", "fee_btc_address must be a Bitcoin address.");
  if (!nearAcct && !evmAddr && !tn && !btcAddr) throw bad("invalid_fee", "With fee_bps, give fee_address (an EVM address: NEAR Intents, Relay, BOB Gateway, Layerswap, RIFT and Chainflip pay it), fee_btc_address (RIFT pays it on swaps to BTC) and/or fee_thorname (THORChain pays it).");
  return { bps: n, near: nearAcct || null, evm: evmAddr || null, thorname: tn || null, btc: btcAddr || null };
}
// The fee a route is asked to add, or null if that route can't pay this caller
export function appFeeFor(route, fee, to = null) {
  if (!fee) return null;
  if (route === "near" && fee.near) return { recipient: fee.near, bps: fee.bps };
  if ((route === "relay" || route === "bob" || route === "layerswap") && fee.evm) return { recipient: fee.evm, bps: fee.bps };
  if (route === "thorchain" && fee.thorname) return { recipient: fee.thorname, bps: fee.bps };
  // RIFT pays on the chain of the coin received
  if (route === "rift") {
    const recipient = to?.chain === "BTC" ? fee.btc : RIFT_FEE_EVM.has(to?.chain) ? fee.evm : null;
    return recipient ? { recipient, bps: fee.bps } : null;
  }
  if (route === "chainflip" && fee.chainflip) return { recipient: fee.chainflip, bps: fee.bps };
  return null;
}
// The fee as a signed quote carries it: one recipient, for the quote's own route
export function feeFromQuote(route, bps, recipient, to) {
  if (route === "chainflip") {
    if (!Number.isInteger(bps) || bps < 1 || bps > FEE_MAX_BPS) throw bad("invalid_fee", "The fee in this quote isn't valid.");
    return { bps, near: null, evm: null, thorname: null, btc: null, chainflip: recipient };
  }
  const btc = route === "rift" && to?.chain === "BTC";
  return parseFee({ bps, near: route === "near" ? recipient : null, thorname: route === "thorchain" ? recipient : null, btc: btc ? recipient : null,
    evm: route === "relay" || route === "bob" || route === "layerswap" || (route === "rift" && !btc) ? recipient : null });
}

// ---------- Cached route data (per server instance or browser tab) ----------
const memo = new Map();
function cached(key, ttlMs, fn) {
  const hit = memo.get(key);
  if (hit && Date.now() - hit.t < ttlMs) return hit.p;
  const p = Promise.resolve().then(fn);
  memo.set(key, { t: Date.now(), p });
  p.catch(() => { if (memo.get(key)?.p === p) memo.delete(key); });
  return p;
}
const settle = (p, fallback) => p.then((v) => v, () => fallback);

// ---------- Route metadata ----------
// What each route supports (pool lists, token lists, chains). It changes slowly, but fetching all of it takes
// dozens of requests. The server keeps it as a snapshot (functions/_shared/meta.js) and hands it in through
// useMetaSource, so a quote request only asks for prices. Without a source (browser), it is fetched live.
const PIECES = {
  thor: fetchAssets,
  maya: mayaPools,
  memoless: fetchMemolessAssets,
  near: tokens,
  relay: relayMetaSlim,
  bob: bobRouteList,
  layerswap: layerswapNetworksSlim,
};
// Fetches every piece. A piece that fails keeps its value from prev (if any) and is listed in failed.
export async function collectMeta(prev = null) {
  const pieces = {}, failed = [];
  await Promise.all(Object.entries(PIECES).map(async ([k, fn]) => {
    try { pieces[k] = await fn(); } catch { failed.push(k); pieces[k] = prev?.pieces?.[k] ?? null; }
  }));
  if (!Array.isArray(pieces.thor) || !pieces.thor.length) throw new Error("THORChain pools couldn't be loaded.");
  return { t: Date.now(), pieces, failed };
}
let metaSource = null;
export function useMetaSource(fn) { if (metaSource !== fn) { metaSource = fn; memo.delete("universe"); } }

// EVM tokens from NEAR Intents' token list. EVM only: contract addresses there are case-insensitive, which the
// THORChain-style asset id needs. The id is upper case (the API upper-cases ids it is given); symbol keeps its case.
const NEAR_EVM = { eth: "ETH", bsc: "BSC", base: "BASE", avax: "AVAX", arb: "ARB", hood: "HOOD" };
const tokenKey = (a) => `${a.chain}|${a.address ? String(a.address).toLowerCase() : "native"}`;
function nearEvmAssets(list) {
  const out = [];
  for (const t of Array.isArray(list) ? list : []) {
    const chain = NEAR_EVM[t?.blockchain];
    const addr = String(t?.contractAddress || "").toLowerCase();
    const sym = String(t?.symbol || "");
    if (!chain || !/^0x[0-9a-f]{40}$/.test(addr) || !/^[A-Za-z0-9]{1,16}$/.test(sym)) continue;
    out.push({ id: `${chain}.${sym.toUpperCase()}-${addr.toUpperCase()}`, chain, symbol: sym, address: addr, priceUSD: Number(t.price) || 0, depthUSD: 0 });
  }
  return out;
}

// Every asset any API route can send or receive, with the route lists used to pick routes for a pair.
export function universe() {
  return cached("universe", metaSource ? 60_000 : 10 * 60_000, async () => {
    const { pieces: p } = metaSource ? await metaSource() : await collectMeta();
    // The route modules use the same data for their quotes, so they don't fetch it again
    nearSeed(p.near); relaySeed(p.relay); bobSeed(p.bob); layerswapSeed(p.layerswap);
    const thor = p.thor.map((a) => ({ ...a, depthUSD: a.depthUSD ?? Infinity })); // Infinity (RUNE) is stored as null
    const seen = new Set(thor.map((a) => a.id));
    const all = [...thor];
    for (const a of [...(p.maya || []), ...EXTRA_ASSETS.map((x) => ({ ...parseAsset(x.id), priceUSD: 0, depthUSD: 0 }))]) {
      if (!seen.has(a.id)) { seen.add(a.id); all.push(a); }
    }
    // The EVM tokens on NEAR Intents' token list, as on the swap page (App.jsx nearExtraAssets): skipped when the same
    // chain + contract is already listed under another id
    const held = new Set(all.map(tokenKey));
    for (const a of nearEvmAssets(p.near)) {
      const k = tokenKey(a);
      if (!seen.has(a.id) && !held.has(k)) { seen.add(a.id); held.add(k); all.push(a); }
    }
    const [near, relay, bob, layerswap] = await Promise.all([
      p.near ? settle(nearSupportedIds(all), new Set()) : new Set(),
      p.relay ? settle(relaySupportedIds(all), { origin: new Set(), dest: new Set() }) : { origin: new Set(), dest: new Set() },
      p.bob ? settle(bobSupportedIds(all), new Set()) : new Set(),
      p.layerswap ? settle(layerswapSupportedIds(all), new Set()) : new Set(),
    ]);
    const thorIds = new Set(thor.map((a) => a.id));
    // RIFT: native coins and tokens (by contract) on the chains it serves. It needs no metadata; a pair it can't fill
    // is listed in unavailable when quoted.
    const rift = new Set(all.filter((a) => riftAsset(a)).map((a) => a.id));
    // Chainflip: a fixed list of coins and contracts (chainflipapi.js); a pair it can't fill is listed in unavailable
    const chainflip = new Set(all.filter((a) => cfAsset(a)).map((a) => a.id));
    const sendable = new Set((p.memoless || []).map((a) => a.id));
    const sendRoutes = (a) => [
      thorIds.has(a.id) && sendable.has(a.id) && "thorchain", near.has(a.id) && "near", relay.origin.has(a.id) && "relay",
      a.id === "BTC.BTC" && bob.size > 0 && "bob", layerswap.has(a.id) && "layerswap", rift.has(a.id) && "rift", chainflip.has(a.id) && "chainflip",
    ].filter(Boolean);
    const receiveRoutes = (a) => [
      thorIds.has(a.id) && "thorchain", near.has(a.id) && "near", relay.dest.has(a.id) && "relay", bob.has(a.id) && "bob", layerswap.has(a.id) && "layerswap", rift.has(a.id) && "rift", chainflip.has(a.id) && "chainflip",
    ].filter(Boolean);
    const assets = all
      .map((a) => ({ ...a, send: sendRoutes(a), receive: receiveRoutes(a) }))
      .filter((a) => a.send.length || a.receive.length)
      .sort((x, y) => (y.depthUSD || 0) - (x.depthUSD || 0));
    return { assets, byId: new Map(assets.map((a) => [a.id, a])), thorIds, sendable, near, relay, bob, rift, chainflip, layerswapReady: !!p.layerswap };
  });
}

// Public list: what each asset is and which routes can send or receive it
export async function listAssets() {
  const u = await universe().catch(() => { throw new ApiError(503, "unavailable", "The asset list couldn't be loaded from the routes. Please try again shortly."); });
  return u.assets.map((a) => ({ id: a.id, chain: a.chain, symbol: a.symbol, contract: a.address || null, send: a.send, receive: a.receive }));
}

export async function findAsset(id, field) {
  const v = normId(id);
  if (!ASSET_RE.test(v)) throw bad("invalid_asset", `${field} must be an asset ID such as BTC.BTC or ETH.USDC-0XA0B86991C6218B36C1D19D4A2E9EB0CE3606EB48.`);
  const u = await universe().catch(() => { throw new ApiError(503, "unavailable", "The asset list couldn't be loaded from the routes. Please try again shortly."); });
  const a = u.byId.get(v);
  if (!a) throw bad("unknown_asset", `${field} ${v} isn't supported. GET /api/v1/assets lists every supported asset.`);
  return a;
}

const inbound = () => cached("inbound", 60_000, fetchInbound);

// Which API routes can carry this pair right now (before asking them for a price)
export async function routesFor(from, to) {
  const u = await universe();
  const out = [];
  if (u.thorIds.has(from.id) && u.thorIds.has(to.id) && u.sendable.has(from.id)) out.push("thorchain");
  if (u.near.has(from.id) && u.near.has(to.id)) out.push("near");
  if (u.relay.origin.has(from.id) && u.relay.dest.has(to.id)) out.push("relay");
  if (from.id === "BTC.BTC" && u.bob.has(to.id)) out.push("bob");
  if (u.layerswapReady && (await settle(layerswapPair(from, to), null))) out.push("layerswap");
  if (u.rift.has(from.id) && u.rift.has(to.id) && riftPair(from, to)) out.push("rift");
  if (from.id !== to.id && u.chainflip.has(from.id) && u.chainflip.has(to.id)) out.push("chainflip");
  return out;
}

const withTimeout = (p, ms) => Promise.race([p, new Promise((_, rej) => setTimeout(() => rej(new Error("The route didn't answer in time.")), ms))]);
const minMessage = (e8, from) => `Below this route's minimum of ${fromE8(e8)} ${from.symbol}.`;

// One route's price for the pair, normalised: { expectedE8, seconds } or a thrown error with a short reason.
async function routeQuote(route, { from, to, amount, slippageBps, fee }) {
  const appFee = appFeeFor(route, fee, to);
  if (route === "thorchain") {
    const ib = await settle(inbound(), {});
    const halted = [from.chain, to.chain].find((c) => ib[c]?.halted || ib[c]?.chain_trading_paused);
    if (halted) throw new Error(`${halted} is paused on THORChain right now.`);
    const affiliate = appFee ? { name: appFee.recipient, bps: appFee.bps } : null;
    if (affiliate && !(await thornameActive(affiliate.name))) throw new Error("fee_thorname isn't a registered THORName, or it expires within a day.");
    const q = await fetchQuote({ from: from.id, to: to.id, amount1e8: toE8(amount).toString(), affiliate });
    if ((q.fees?.slippage_bps || 0) > slippageBps) throw new Error("Price impact is above slippage_bps. Use a smaller amount or a higher slippage_bps.");
    return { expectedE8: BigInt(q.expected_amount_out), seconds: Number(q.total_swap_seconds) || null, ...(affiliate ? { feeShareBps: affiliate.bps } : {}) };
  }
  const q = route === "near" ? await nearQuote({ from, to, amount, slippageBps, appFee })
    : route === "relay" ? await relayQuote({ from, to, amount, appFee })
    : route === "bob" ? await bobQuote({ from, to, amount, slippageBps, appFee })
    : route === "rift" ? await riftQuote({ from, to, amount, appFee })
    : route === "chainflip" ? await cfApiQuote({ from, to, amount, appFee })
    : await layerswapQuote({ from, to, amount, slippageBps, appFee });
  if (q.belowMinOnly) throw new Error(minMessage(q.recommended_min_amount_in, from));
  return { expectedE8: BigInt(q.expected_amount_out || 0), seconds: Number(q.total_swap_seconds) || null, ...(appFee ? { feeShareBps: q.appFeeShareBps ?? appFee.bps, ...(q.appFeeOutE8 ? { feeOutE8: q.appFeeOutE8 } : {}) } : {}) };
}

// Prices from every API route for one swap, best first. Routes that can't quote are listed with the reason.
export async function quoteAll({ from, to, amount, slippageBps, pause, fee = null }) {
  if (from.id === to.id) throw bad("same_asset", "from and to must be different assets.");
  const routes = await routesFor(from, to);
  // Chainflip pays to an account: the one tied to the app's EVM address, if it has one
  if (fee?.evm && !fee.chainflip && routes.includes("chainflip") && !isPaused(pause, "chainflip")) {
    try { fee = { ...fee, chainflip: await withTimeout(cached(`cf-fee|${fee.evm.toLowerCase()}`, 5 * 60_000, () => cfFeeAccount(fee.evm)), 6000) }; } catch { fee = { ...fee, chainflipError: "Chainflip's account list is unavailable right now, so the fee can't be added." }; }
  }
  const results = await Promise.all(routes.map(async (route) => {
    if (pause?.region?.includes(route)) return { route, error: "Not available in your region." };
    if (isPaused(pause, route)) return { route, error: "Paused by MeritSwap right now." };
    // With an integrator fee, only routes that can pay it are priced, so every quote returned carries the fee
    const appFee = appFeeFor(route, fee, to);
    if (fee && !appFee) return { route, error: feeMissing(route, fee, to) };
    try {
      const r = await withTimeout(routeQuote(route, { from, to, amount, slippageBps, fee }), QUOTE_TIMEOUT_MS);
      if (!(r.expectedE8 > 0n)) return { route, error: "No price for this amount." };
      return { route, ...r, ...(appFee ? { feeRecipient: appFee.recipient } : {}) };
    } catch (e) {
      return { route, error: String(e?.message || "Unavailable").slice(0, 200) };
    }
  }));
  const ok = results.filter((r) => !r.error).sort((a, b) => (b.expectedE8 > a.expectedE8 ? 1 : b.expectedE8 < a.expectedE8 ? -1 : 0));
  return { quotes: ok, unavailable: results.filter((r) => r.error).map(({ route, error }) => ({ route, reason: error })) };
}

// ---------- Opening a swap ----------
// Checks the caller's addresses for a route before anything is asked of the route (cheap, and it doesn't use up
// the caller's hourly allowance of open swaps on a typo).
export function checkSwapInput({ route, from, to, destination, refundAddress }) {
  if (!API_ROUTES.includes(route)) throw bad("invalid_route", "This route can't be opened through the API.");
  const dest = String(destination ?? "").trim();
  const refund = String(refundAddress ?? "").trim();
  if (!dest || dest.length > 200 || !isValidAddress(to.chain, dest)) throw bad("invalid_destination", `destination isn't a valid ${to.chain} address.`);
  if (NEEDS_REFUND.has(route)) {
    if (!refund || refund.length > 200 || !isValidAddress(from.chain, refund)) throw bad("invalid_refund_address", `refund_address must be a valid ${from.chain} address for this route. Refunds go there if the swap can't complete.`);
  } else if (refund) {
    throw bad("refund_not_supported", "THORChain refunds to the address the deposit was sent from. Leave refund_address empty for this route.");
  }
  if (to.chain === "ZEC" && /^u1/i.test(dest) && route !== "near") throw bad("shielded_not_supported", "Only NEAR Intents can pay a shielded (u1) Zcash address. Use a near quote, or a transparent (t1) address.");
  return { dest, refund };
}

// q is the quote the caller was shown (signed by the API, so it can't be changed). The route is asked again with the
// caller's addresses, and the swap opens only if every check in deposit.js passes, including "the fresh price is not
// worse than the quote minus slippage".
export async function openSwap({ route, from, to, amount, slippageBps, expectedE8, destination, refundAddress, pause, fee = null }) {
  const { dest, refund } = checkSwapInput({ route, from, to, destination, refundAddress });
  if (pause?.region?.includes(route)) throw new ApiError(403, "region_unavailable", "This route isn't available in your region.");
  if (isPaused(pause, route)) throw new ApiError(503, "route_paused", "This route is paused right now. Request a new quote.");
  if (!(await routesFor(from, to)).includes(route)) throw new ApiError(409, "route_unavailable", "This route can't carry the pair right now. Request a new quote.");
  const appFee = appFeeFor(route, fee, to);
  if (fee && !appFee) throw new ApiError(400, "fee_not_supported", "This route can't carry the integrator fee in this quote.");
  let ch;
  try {
    ch = await openDeposit({ src: route, amt: amount, q: { expected_amount_out: String(expectedE8) }, from, to, dest, refundAddr: refund, slippage: slippageBps, pause, appFee }, { cfQuote: cfApiQuote, cfOpenChannel: cfApiOpenChannel });
  } catch (e) {
    const msg = String(e?.message || "The route couldn't open the swap.").slice(0, 300);
    // 422, not 502: Cloudflare swaps a 502 for its own HTML page, so callers would never see this message
    const status = /price moved|impact/i.test(msg) ? 409 : 422;
    throw new ApiError(status, status === 409 ? "price_moved" : "route_error", msg, e?.suggestAmount ? { suggest_amount: fromE8(toE8(String(e.suggestAmount))) } : {});
  }
  return { ...ch, source: route, from, to, dest, refundAddr: refund };
}

// What the caller sends, and where, for an opened channel
export function depositOf(ch) {
  return {
    address: ch.address,
    amount: String(ch.amount),
    asset: ch.from.id,
    // Only NEAR returns a deposit memo/tag the sender must include (chains such as XRP). THORChain's wallet-free
    // route needs no memo: the swap is recognised from the exact amount, so it must be sent exactly.
    memo: ch.source === "near" && ch.memo ? ch.memo : null,
    exact_amount_required: ch.source === "thorchain",
    expires_at: ch.expiresAt ? new Date(ch.expiresAt).toISOString() : null,
  };
}

// ---------- Status ----------
// o: a swap record as stored for tracking links (decodeTrack format). Returns a route-independent state.
export async function swapStatus(o) {
  const route = o.source || "thorchain";
  let st = null;
  if (route === "near") st = await nearStatus(o.address, o.memo);
  else if (route === "relay") st = await relayStatus(o.address, o.to, o.dest);
  else if (route === "bob") st = await bobStatus(o.id, o.to);
  else if (route === "layerswap") st = await layerswapStatus(o.id);
  else if (route === "rift") st = await riftStatus(o.id, { to: o.to, dest: o.dest, expectedOut: o.expectedOut, since: o.createdAt });
  else if (route === "chainflip") {
    try { st = await cfApiStatus(o.id, { to: o.to, dest: o.dest, createdAt: o.createdAt }); } catch { throw new ApiError(503, "unavailable", "Chainflip's status is unavailable right now. Please try again shortly."); }
  }
  else if (route === "thorchain") {
    const a = await findSwap({ destination: o.dest, fromAsset: o.from?.id, toAsset: o.to?.id, since: o.createdAt || 0 });
    // Only a swap of this record's own amount counts (another swap to the same address must not be reported)
    const want = toE8(String(o.amount || "0"));
    const inAmt = a?.in?.flatMap((i) => i.coins || []).find((c) => c.asset === o.from?.id)?.amount;
    if (a && inAmt && want > 0n) {
      const diff = BigInt(inAmt) > want ? BigInt(inAmt) - want : want - BigInt(inAmt);
      if (diff * 2000n <= want) {
        st = {
          status: a.status === "pending" ? "pending" : a.type === "refund" ? "refund" : "success",
          type: a.type === "refund" ? "refund" : "swap",
          in: [{ txID: a.in?.[0]?.txID || "" }], out: [{ txID: a.out?.find((x) => x.txID)?.txID || "" }],
          explorer: a.in?.[0]?.txID ? `https://thorchain.net/tx/${a.in[0].txID}` : "https://thorchain.net/",
          outAmount: a.outAmount,
        };
      }
    }
  } else {
    throw new ApiError(404, "unknown_route", "This swap wasn't opened on a route the API can track.");
  }
  const now = Date.now();
  const state = !st ? (o.expiresAt && now > o.expiresAt + 30 * 60_000 ? "expired" : "awaiting_deposit")
    : st.status === "success" ? "completed"
    : st.status === "refund" ? "refunded"
    : st.type === "refund" ? "refunding"
    // RIFT paused the order for a manual review (address screening, or a refund it couldn't send)
    : st.review ? "under_review" : "processing";
  return {
    state,
    deposit_tx: st?.in?.[0]?.txID || null,
    payout_tx: st?.out?.[0]?.txID || null,
    amount_out: st?.outAmount > 0 ? String(st.outAmount) : null,
    explorer: st?.explorer || null,
  };
}
