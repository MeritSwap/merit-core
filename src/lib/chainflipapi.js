// Chainflip without the official SDK: prices, channels and status for the public API (/api/v1) and the MCP server, where
// the SDK is too large to run, and opening a channel on the site as well (chainflip.js). It makes the same calls the SDK makes (Chainflip's swap service for prices and
// status, MeritSwap's broker for opening a deposit channel), through the same proxy, and runs the same channel check
// as the site: cfCheckChannel lives here and chainflip.js uses it too.
// This file is part of MeritSwap's open-source core (AGPL-3.0, see LICENSE and ADDITIONAL-TERMS.md).
import { sameAddr } from "./address";
import { CONFIG } from "../config";
import { channelOnChain, cfDecimals, accountBytes } from "./chainflipchain";

const sleep = (ms) => new Promise((ok) => setTimeout(ok, ms));

// ---------- Channel check (site and API) ----------
// The broker's answer proves nothing by itself: Chainflip must show this channel paying our recipient, refunding to our
// address, swapping the picked coins and keeping the price protection. It is read from Chainflip's chain state, which has
// it at once (chainflipchain.js). Only if that can't be read is the swap service asked, which lists a channel after it
// was indexed, for up to about 20 s. If neither confirms it, no address is given (fail closed).
export async function cfCheckChannel(s, r, { quote, destAddress, refundAddress, slippageBps, appFee = null }, tries = 7, wait = 3000) {
  const raw = quote.raw || {};
  if (raw.estimatedPrice && raw.srcAsset && raw.destAsset) {
    const done = await channelOnChain({
      id: r.depositChannelId, depositAddress: r.depositAddress, expiryBlock: r.depositChannelExpiryBlock,
      src: raw.srcAsset, dest: raw.destAsset, destAddress, refundAddress, dca: raw.type === "DCA" ? raw.dcaParams : null,
      minPriceX128: r.minPriceX128 ?? minPriceX128(raw.estimatedPrice, slippageBps, cfDecimals(raw.srcAsset), cfDecimals(raw.destAsset)),
      exactPrice: r.minPriceX128 != null, maxFeeBps: CONFIG.CF_BROKER_FEE_BPS, appFee,
    });
    if (done) return true;
  }
  let st = null;
  for (let i = 0; i < tries && !st?.depositChannel; i++) {
    if (i) await sleep(wait);
    st = await s.getStatusV2({ id: r.depositChannelId }).catch(() => null);
  }
  const bad = (why) => new Error(`Security check failed: ${why}. Nothing was sent.`);
  const dc = st?.depositChannel;
  if (!dc) throw bad("Chainflip couldn't confirm the new channel");
  if (!sameAddr(dc.depositAddress, r.depositAddress)) throw bad("the channel's deposit address doesn't match");
  if (!sameAddr(st.destAddress, destAddress)) throw bad("the channel's recipient doesn't match yours");
  const fok = st.fillOrKillParams || dc.fillOrKillParams;
  if (!sameAddr(fok?.refundAddress, refundAddress)) throw bad("the channel's refund address doesn't match yours");
  const q = quote.raw || {};
  const up = (x) => String(x ?? "").toUpperCase();
  if (up(st.srcAsset) !== up(q.srcAsset?.asset) || up(st.srcChain) !== up(q.srcAsset?.chain)
    || up(st.destAsset) !== up(q.destAsset?.asset) || up(st.destChain) !== up(q.destAsset?.chain)) throw bad("the channel swaps different coins");
  // Integrator fee: only the one asked for, paid to the app's account, and nothing beyond the broker's operating fee
  if (appFee) {
    const list = Array.isArray(st.brokers) ? st.brokers : [];
    const sum = (f) => list.filter(f).reduce((n, x) => n + (Number(x?.commissionBps) || 0), 0);
    if (sum((x) => x?.account === appFee.recipient) !== appFee.bps || sum((x) => x?.account !== appFee.recipient) > CONFIG.CF_BROKER_FEE_BPS) throw bad("the channel doesn't carry the integrator fee that was asked for");
  }
  // Price protection: the channel's minimum price must not be lower than the quote minus the user's slippage
  const rate = (Number(quote.expected_amount_out) / 1e8) / (Number(q.depositAmount) / 10 ** Number(quote.srcDecimals));
  const minPrice = Number(fok?.minPrice);
  if (rate > 0 && !(minPrice >= rate * (1 - slippageBps / 10000) * 0.98)) throw bad("the channel's price protection is lower than you set");
  return st;
}

// ---------- Assets ----------
// The coins Chainflip swaps on the chains MeritSwap lists: [chain code, symbol, contract, Chainflip chain, decimals].
// Contracts are fixed here, so an answer from outside can never decide which token is meant.
const ASSETS = [
  ["BTC", "BTC", "", "Bitcoin", 8],
  ["ETH", "ETH", "", "Ethereum", 18],
  ["ETH", "FLIP", "0x826180541412D574cf1336d22c0C0a287822678A", "Ethereum", 18],
  ["ETH", "USDC", "0xA0b86991c6218b36c1d19D4a2e9Eb0cE3606eB48", "Ethereum", 6],
  ["ETH", "USDT", "0xdAC17F958D2ee523a2206206994597C13D831ec7", "Ethereum", 6],
  ["ETH", "WBTC", "0x2260FAC5E5542a773Aa44fBCfeDf7C193bc2C599", "Ethereum", 8],
  ["ETH", "CBBTC", "0xcbB7C0000aB88B473b1f5aFd9ef808440eed33Bf", "Ethereum", 8],
  ["ARB", "ETH", "", "Arbitrum", 18],
  ["ARB", "USDC", "0xaf88d065e77c8cC2239327C5EDb3A432268e5831", "Arbitrum", 6],
  ["ARB", "USDT", "0xFd086bC7CD5C481DCC9C85ebE478A1C0b69FCbb9", "Arbitrum", 6],
  ["SOL", "SOL", "", "Solana", 9],
  ["SOL", "USDC", "EPjFWdd5AufqSSqeM2qN1xzybapC8G4wEGGkZwyTDt1v", "Solana", 6],
  ["SOL", "USDT", "Es9vMFrzaCERmJfrF4H2FYD4KCoNkY11McCe8BenwNYB", "Solana", 6],
  ["TRON", "TRX", "", "Tron", 6],
  ["TRON", "USDT", "TR7NHqjeKQxGTCi8q8ZY4pL8otSzgjLj6t", "Tron", 6],
  ["BSC", "BNB", "", "Bsc", 18],
  ["BSC", "USDT", "0x55d398326f99059fF775485246999027B3197955", "Bsc", 18],
];
// Chainflip's own name for an asset, or null if it doesn't carry it (same chain, symbol and contract required)
export function cfAsset(a) {
  const x = ASSETS.find(([chain, symbol, contract]) => chain === a?.chain && symbol === String(a.symbol || "").toUpperCase()
    && contract.toLowerCase() === String(a.address || "").toLowerCase());
  return x ? { chain: x[3], asset: x[1], decimals: x[4] } : null;
}

const toBase = (amount, dec) => {
  const [i, f = ""] = String(amount).split(".");
  return BigInt(i || "0") * 10n ** BigInt(dec) + BigInt((f + "0".repeat(dec)).slice(0, dec) || "0");
};
const baseToText = (v, dec) => {
  const s = BigInt(v).toString().padStart(dec + 1, "0");
  const f = s.slice(-dec).replace(/0+$/, "");
  return s.slice(0, -dec) + (f ? `.${f}` : "");
};
const toE8 = (v, dec) => (BigInt(v) * 10n ** 8n) / 10n ** BigInt(dec);

async function getJson(path) {
  const r = await fetch(`${CONFIG.CF_BACKEND}/${path}`, { headers: { accept: "application/json" } });
  return { status: r.status, ok: r.ok, body: await r.json().catch(() => null) };
}

// ---------- Integrator fee ----------
// Chainflip credits a swap's commission to accounts on its own chain. Apps that register at chainflip-broker.io (free)
// get such an account there, tied for good to their own Ethereum address: its balance can only be paid out to that
// address. The list is public, so an app's account is found from its fee address. Returns the account or null.
const BAAS = "cFJZVRaybb2PBwxTiAiRLiQfHY4KPB3RpJK22Q7Fhqk979aCH";
export async function cfFeeAccount(evmAddress) {
  const r = await fetch(CONFIG.CF_RPC, { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ id: 1, jsonrpc: "2.0", method: "cf_get_affiliates", params: [BAAS] }) });
  const j = await r.json().catch(() => null);
  if (!r.ok || !Array.isArray(j?.result)) throw new Error("Chainflip's account list is unavailable right now.");
  const hit = j.result.filter((x) => sameAddr(x?.[1]?.withdrawal_address, evmAddress) && accountBytes(x[0])).sort((a, b) => a[1].short_id - b[1].short_id)[0];
  return hit ? hit[0] : null;
}

// ---------- Price ----------
// Same result format as chainflip.js cfQuote, so deposit.js runs the same checks on it
export async function cfApiQuote({ from, to, amount, appFee = null }) {
  const fa = cfAsset(from), ta = cfAsset(to);
  if (!fa || !ta) throw Object.assign(new Error("Pair not supported on Chainflip"), { unsupported: true });
  const base = toBase(amount, fa.decimals);
  // The broker's operating fee (and an integrator fee) is part of the quote, so the amount shown is what the channel will pay out
  const { status, ok, body } = await getJson(`v2/quote?${new URLSearchParams({
    amount: base.toString(), srcChain: fa.chain, srcAsset: fa.asset, destChain: ta.chain, destAsset: ta.asset,
    isVaultSwap: "false", isOnChain: "false", brokerCommissionBps: String(CONFIG.CF_BROKER_FEE_BPS + (appFee?.bps || 0)), dcaV2Enabled: "false",
  })}`);
  if (!ok) {
    const msg = String(body?.message || "");
    const min = /below minimum swap amount \((\d{1,40})\)/.exec(msg);
    // Rounded up, so the minimum that is shown is always enough
    if (min) return { source: "chainflip", belowMinOnly: true, recommended_min_amount_in: String((BigInt(min[1]) * 10n ** 8n + 10n ** BigInt(fa.decimals) - 1n) / 10n ** BigInt(fa.decimals)) };
    if (/above maximum/i.test(msg)) throw new Error("The amount is above Chainflip's maximum.");
    if (/liquidity/i.test(msg)) throw new Error("Not enough liquidity on Chainflip for this amount.");
    if (/maintenance/i.test(msg)) throw new Error("Chainflip is down for maintenance right now.");
    throw new Error(status >= 500 || status === 429 ? "Chainflip is temporarily unavailable." : "No Chainflip price for this pair right now.");
  }
  const same = (x, a) => x?.chain === a.chain && String(x?.asset).toUpperCase() === a.asset.toUpperCase();
  // Only quotes for exactly this swap that a deposit channel can carry; of those, the one that pays most
  const best = (Array.isArray(body) ? body : [])
    .filter((q) => q && !q.isVaultSwap && !q.isOnChain && !q.ccmParams && /^[1-9]\d{0,40}$/.test(String(q.egressAmount))
      && String(q.depositAmount) === base.toString() && same(q.srcAsset, fa) && same(q.destAsset, ta))
    .sort((a, b) => (BigInt(b.egressAmount) > BigInt(a.egressAmount) ? 1 : -1))[0];
  if (!best) throw new Error("No Chainflip route for this pair right now");
  return {
    source: "chainflip", raw: best, srcDecimals: fa.decimals, destDecimals: ta.decimals,
    expected_amount_out: toE8(best.egressAmount, ta.decimals).toString(),
    total_swap_seconds: Math.round(Number(best.estimatedDurationSeconds)) || null,
    dca: best.type === "DCA",
  };
}

// ---------- Opening a channel ----------
// The minimum price Chainflip enforces: the quoted price minus the slippage, as price x 2^128 in base units. Computed
// with whole numbers only.
export function minPriceX128(price, slippageBps, srcDecimals, destDecimals) {
  const m = /^(\d{1,40})(?:\.(\d{1,40}))?$/.exec(String(price));
  if (!m || !Number.isInteger(slippageBps) || slippageBps < 0 || slippageBps >= 10_000) throw new Error("Chainflip returned an unusable price. Try again.");
  const f = m[2] || "";
  const num = BigInt(m[1] + f) * BigInt(10_000 - slippageBps) * 2n ** 128n * 10n ** BigInt(destDecimals);
  const v = num / (10_000n * 10n ** BigInt(f.length) * 10n ** BigInt(srcDecimals));
  if (!(v > 0n)) throw new Error("Chainflip returned an unusable price. Try again.");
  return v;
}

const statusOf = (id) => getJson(`v2/swaps/${encodeURIComponent(id)}`);
// The reader cfCheckChannel expects: a status, or an error while the channel isn't indexed yet
const reader = { getStatusV2: async ({ id }) => { const { ok, body } = await statusOf(id); if (!ok || !body) throw new Error("not found"); return body; } };

// The broker writes block numbers as a number or as hex text
const expiryBlock = (v) => (Number.isSafeInteger(v) || /^(0x[0-9a-f]{1,16}|\d{1,16})$/i.test(String(v)) ? BigInt(v) : null);

const BLOCKS_PER_MINUTE = 10; // Chainflip makes a block every 6 s
// Opens a deposit channel through MeritSwap's broker with no commission. If the price falls below the minimum, the
// deposit is refunded to refundAddress. The channel is read back from Chainflip and returned only if it passes.
export async function cfApiOpenChannel({ quote, destAddress, refundAddress, slippageBps, appFee = null }, { tries, wait } = {}) {
  const q = quote.raw;
  if (appFee && !(accountBytes(appFee.recipient) && Number.isInteger(appFee.bps) && appFee.bps >= 1 && appFee.bps <= 100)) throw new Error("The integrator's Chainflip account isn't valid.");
  const dca = q.type === "DCA" ? q.dcaParams : null;
  if (q.type === "DCA" && !(Number.isInteger(dca?.numberOfChunks) && dca.numberOfChunks > 0 && Number.isInteger(dca?.chunkIntervalBlocks))) throw new Error("Chainflip returned an incomplete quote. Try again.");
  const live = Number(q.recommendedLivePriceSlippageTolerancePercent);
  const minutes = Math.min(Math.max(Number(q.recommendedRetryDurationMinutes) || 10, 1), 60);
  // A fraction of a basis point is dropped, which only makes the protection a little tighter
  const minPrice = minPriceX128(q.estimatedPrice, Math.floor(Number(slippageBps)), quote.srcDecimals, quote.destDecimals ?? cfDecimals(q.destAsset));
  const asset = (a) => ({ chain: a.chain, asset: a.asset });
  const params = [
    asset(q.srcAsset), asset(q.destAsset), destAddress,
    0, // MeritSwap's own commission: none. The broker adds only its operating fee, already in the quote
    null, // no contract call
    Number.isInteger(q.maxBoostFeeBps) ? q.maxBoostFeeBps : null,
    appFee ? [{ account: appFee.recipient, bps: appFee.bps }] : null, // the integrator fee, if the app asked for one
    {
      retry_duration: Math.ceil(minutes * BLOCKS_PER_MINUTE),
      refund_address: refundAddress,
      min_price: `0x${minPrice.toString(16)}`,
      max_oracle_price_slippage: live > 0 && live <= 100 ? Math.round(live * 100) : null,
      refund_ccm_metadata: null,
    },
    dca ? { number_of_chunks: dca.numberOfChunks, chunk_interval: dca.chunkIntervalBlocks } : null,
  ];
  const res = await fetch(CONFIG.CF_BROKER, {
    method: "POST", headers: { "content-type": "application/json" },
    body: JSON.stringify([{ id: "1", jsonrpc: "2.0", method: "broker_request_swap_deposit_address", params }]),
  });
  const j = await res.json().catch(() => null);
  const r = (Array.isArray(j) ? j[0] : j)?.result;
  if (!res.ok || !r) throw new Error("Chainflip couldn't open the swap right now. Nothing was sent. Please try again.");
  if (typeof r.address !== "string" || !r.address || !Number.isSafeInteger(r.issued_block) || !Number.isSafeInteger(r.channel_id)) throw new Error("Chainflip didn't return a deposit address. Try again.");
  const id = `${r.issued_block}-${q.srcAsset.chain}-${r.channel_id}`;
  await cfCheckChannel(reader, {
    depositChannelId: id, depositAddress: r.address, depositChannelExpiryBlock: expiryBlock(r.source_chain_expiry_block), minPriceX128: minPrice,
  }, { quote, destAddress, refundAddress, slippageBps, appFee }, tries, wait);
  const now = Date.now();
  return {
    source: "chainflip", id, address: r.address,
    amount: baseToText(q.depositAmount, quote.srcDecimals),
    // Shown to the user for at most 30 minutes, as on the site
    expiresAt: now + 30 * 60_000, createdAt: now,
    // MeritSwap's server tags the channels it opened, so the swap record can prove the swap came from MeritSwap
    ...(typeof r.merit_open === "string" && /^[A-Za-z0-9_-]{24}$/.test(r.merit_open) ? { openTag: r.merit_open } : {}),
  };
}

// ---------- Status ----------
// { status, type, in, out } as the other routes report it; null while no deposit was seen
export async function cfApiStatus(id, { to, dest, createdAt } = {}, wait = 800) {
  if (!/^\d{1,12}-[A-Za-z]{2,12}-\d{1,12}$/.test(String(id || ""))) return null;
  // The swap service limits requests and can refuse one now and then: asked up to three times
  let a = null;
  for (let i = 0; i < 3 && !a?.ok && a?.status !== 404; i++) {
    if (i) await sleep(wait);
    a = await statusOf(id).catch(() => null);
  }
  const { ok, status, body: st } = a || {};
  if (status === 404) return null;
  // In the first 30 seconds no deposit can have been seen yet, so there is nothing to report either way
  if (!ok && Date.now() - Number(createdAt) < 30_000) return null;
  if (!ok || !st) throw new Error("Chainflip's status is unavailable right now.");
  // The record's recipient must be this channel's recipient, so a record can't show someone else's swap
  if (dest && !sameAddr(st.destAddress, dest)) return null;
  if (!st.state || st.state === "WAITING") return null;
  // Success if completed and the output was sent (even with a partial refund); refund if nothing was paid out
  const finished = st.state === "COMPLETED" || st.state === "FAILED";
  const success = st.state === "COMPLETED" && !!st.swapEgress;
  const refund = finished && !success;
  const refunding = refund || (!!st.refundEgress && !st.swapEgress);
  const dec = to ? cfAsset(to)?.decimals : null;
  const paid = String(st.swapEgress?.amount ?? "");
  return {
    // A failed swap counts as refunded only once the refund was sent
    status: success ? "success" : refund && st.refundEgress ? "refund" : "pending",
    type: refunding ? "refund" : "swap",
    in: [{ txID: st.deposit?.txRef || "" }],
    out: [{ txID: st.swapEgress?.txRef || st.refundEgress?.txRef || "" }],
    explorer: /^\d+$/.test(String(st.swapId ?? "")) ? `https://scan.chainflip.io/swaps/${st.swapId}` : `https://scan.chainflip.io/channels/${id}`,
    ...(success && dec && /^\d+$/.test(paid) ? { outAmount: baseToText(paid, dec) } : {}),
  };
}
