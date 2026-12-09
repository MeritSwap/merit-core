// Merit swap opening: after the user confirms, this code opens the deposit channel for each route or prepares
// the wallet transaction. The guard.js checks run on every path; THORChain/Maya vault addresses are additionally
// verified against two independent sources (verify.js). The UI only calls these functions.
// This file is part of Merit's open-source core (AGPL-3.0, see LICENSE and ADDITIONAL-TERMS.md).
import { isMemolessHalted, fetchQuote, createDepositChannel, withLimit, fitMemo } from "./thor";
import { verifyThorAddress, verifyMayaAddress } from "./verify";
import { mayaQuote } from "./maya";
import { nearOpen } from "./near";
import { relayOpen } from "./relay";
import { bobOpen } from "./bob";
import { layerswapOpen } from "./layerswap";
import { cfQuote, cfOpenChannel } from "./chainflip";
import { thorLimitQuote, withTtl, thorTtlBlocks, nearLimitOpen } from "./limit";
import { saneDeposit, sameAmount, memoHasDest, memoAssetOk, memoLimit, notWorse, minOutNotWorse } from "./guard";

// The memo registered with THORChain's wallet-free service is the one that really runs: it must pay the user,
// buy the picked coin, add no fee and keep at least the minimum payout we set.
function checkRegistered(ch, to, dest, minLim) {
  memoHasDest(ch.memo, dest);
  memoAssetOk(ch.memo, to.id);
  const lim = memoLimit(ch.memo);
  if (!(minLim > 0) || !(lim >= minLim * 0.999) || lim > minLim * 1.001) throw new Error("Security check failed: the swap's minimum payout changed. Nothing was sent.");
  return ch;
}

const isPaused = (pause, src) => !!(pause?.paused || pause?.sources?.includes(src));
const fmt8 = (v) => Number(v || 0).toLocaleString("en-US", { maximumFractionDigits: 8 });

// If THORChain has paused wallet-free (memoless) deposits: the UI switches to "paused" with this flag
function memolessHaltedError(msg) {
  const e = new Error(msg);
  e.memolessHalted = true;
  return e;
}

// Open a deposit channel for a route. amt: the amount going to that route (called separately for each part of a split).
// q: the quote the user saw in the confirm window. The channel is returned only if it passed every check.
export async function openChannel({ src, amt, q, from, to, dest, refundAddr, slippage, pause, gas = false }) {
  if (isPaused(pause, src)) throw new Error("Swaps are temporarily paused. Please try again later.");
  const sane = (ch) => saneDeposit(ch, { chain: from.chain, dest, refundAddr });
  // Every route except THORChain (which rounds on purpose, handled below) must ask for exactly the confirmed amount
  const exact = (ch) => sameAmount(sane(ch), amt);
  const base = { from, to, dest, refundAddr };

  if (src === "relay") return { ...notWorse(exact(await relayOpen({ from, to, amount: amt, dest, refundAddr, gas })), q, slippage), ...base, quote: q };
  if (src === "bob") return { ...notWorse(exact(await bobOpen({ from, to, amount: amt, dest, refundAddr, slippageBps: slippage })), q, slippage), ...base, quote: q };
  if (src === "near") return { ...notWorse(exact(await nearOpen({ from, to, amount: amt, dest, refundAddr, slippageBps: slippage })), q, slippage), ...base, quote: q };
  if (src === "layerswap") {
    const ch = minOutNotWorse(exact(await layerswapOpen({ from, to, amount: amt, dest, refundAddr, slippageBps: slippage })), q, slippage);
    return { ...ch, ...base, quote: q };
  }
  if (src === "chainflip") {
    // Open the channel with a fresh quote (price protection is set from this quote)
    const cq = await cfQuote({ from, to, amount: amt });
    if (cq.belowMinOnly) throw new Error(`Minimum for Chainflip is ${fmt8(Number(cq.recommended_min_amount_in) / 1e8)} ${from.symbol}`);
    // The fresh quote must not be below the minimum the user confirmed (same rule as every other route)
    notWorse({ expectedOut: Number(cq.expected_amount_out) / 1e8 }, q, slippage);
    const ch = exact(await cfOpenChannel({ quote: cq, destAddress: dest, refundAddress: refundAddr, slippageBps: slippage }));
    return { ...ch, ...base, expectedOut: Number(cq.expected_amount_out) / 1e8, quote: cq };
  }
  if (src === "thorchain") {
    if (await isMemolessHalted()) throw memolessHaltedError("Wallet-free swaps are paused by THORChain right now. Please try again later.");
    // Fresh price + memo with the recipient address
    const tq = await fetchQuote({ from: from.id, to: to.id, amount1e8: Math.round(Number(amt) * 1e8), destination: dest, interval: q?.streamInterval || 1 });
    if (!tq.memo) throw new Error("Quote is missing swap instructions. Try again.");
    memoHasDest(tq.memo, dest);
    memoAssetOk(tq.memo, to.id);
    // The fresh quote must not be below the minimum the user confirmed (same rule as every other route)
    notWorse({ expectedOut: Number(tq.expected_amount_out) / 1e8 }, q, slippage);
    if ((tq.fees?.slippage_bps || 0) > slippage) throw new Error("Price moved: impact is now above your max slippage. Lower the amount or raise max slippage.");
    // Minimum to receive: expected output minus slippage. If it falls below, THORChain refunds the swap.
    let minLim = Number(tq.expected_amount_out) * (1 - slippage / 10000);
    let memo = withLimit(tq.memo, minLim);
    memoHasDest(memo, dest); // the rewritten memo is checked again before it is used
    let ch = checkRegistered(sane(await createDepositChannel({ asset: from.id, memo, amount: amt, dest })), to, dest, minLim);
    let fq = tq;
    // Wallet-free deposits carry a swap reference in the last digits of the amount, so THORChain rounds the
    // amount to send (on BTC up to ~0.001 above what was entered). The user must never be asked for a very
    // different amount than the one they confirmed, and the expected output must match what is actually sent.
    const asked = Number(amt), need = Number(ch.amount);
    if (!(need > 0)) throw new Error("Couldn't calculate the deposit amount. Try again.");
    if (need > asked * 1.25) {
      const e = new Error(`THORChain's wallet-free route needs ${fmt8(need)} ${from.symbol} for this swap (it rounds the amount to tag your deposit). Enter ${fmt8(need)} ${from.symbol}, or pick another route.`);
      e.suggestAmount = need;
      throw e;
    }
    if (need > asked * 1.005) {
      // Re-price for the amount that will really be sent and register that memo (its limit fits the new amount)
      fq = await fetchQuote({ from: from.id, to: to.id, amount1e8: Math.round(need * 1e8), destination: dest, interval: q?.streamInterval || 1 });
      if (!fq.memo) throw new Error("Quote is missing swap instructions. Try again.");
      memoHasDest(fq.memo, dest);
      memoAssetOk(fq.memo, to.id);
      notWorse({ expectedOut: Number(fq.expected_amount_out) / 1e8 }, q, slippage);
      if ((fq.fees?.slippage_bps || 0) > slippage) throw new Error("Price moved: impact is now above your max slippage. Lower the amount or raise max slippage.");
      minLim = Number(fq.expected_amount_out) * (1 - slippage / 10000);
      memo = withLimit(fq.memo, minLim);
      ch = checkRegistered(sane(await createDepositChannel({ asset: from.id, memo, amount: need, dest })), to, dest, minLim);
      if (Number(ch.amount) > need * 1.25) throw new Error("Couldn't calculate the deposit amount. Try again.");
      ch = { ...ch, adjustedFrom: String(amt) };
    }
    // Is the address the active vault address according to two independent THORChain sources?
    await verifyThorAddress({ chain: from.chain, address: ch.address });
    return { ...ch, source: "thorchain", from, to, dest, expectedOut: Number(fq.expected_amount_out) / 1e8, quote: fq };
  }
  throw new Error("This route can't be used without a wallet.");
}

// Limit order channel: the target price is written into the memo/order, the user sends to the deposit address
export async function openLimitChannel({ src, from, to, amount, price, dest, refundAddr, ttlMs, pause }) {
  if (isPaused(pause, src) || !src) throw new Error("Limit orders are unavailable right now.");
  const sane = (ch) => saneDeposit(ch, { chain: from.chain, dest, refundAddr });
  if (src === "near") return sane(await nearLimitOpen({ from, to, amount, price, dest, refundAddr, ttlMs }));
  if (await isMemolessHalted()) throw new Error("Wallet-free orders are paused by THORChain right now. Please try again later.");
  const q = await thorLimitQuote({ from, to, amount, price, dest });
  const memo = withTtl(q.memo, thorTtlBlocks(ttlMs));
  memoHasDest(memo, dest);
  memoAssetOk(memo, to.id);
  // The order's minimum payout (LIM) must be the target the user set, never lower
  const lim = memoLimit(memo);
  if (!(q.target > 0) || !(lim >= q.target * 0.999)) throw new Error("Security check failed: the order's price doesn't match your target. Nothing was sent.");
  const ch = checkRegistered(sane(await createDepositChannel({ asset: from.id, memo, amount, dest })), to, dest, q.target);
  // Same amount rounding as wallet-free swaps: never ask for a very different amount than the user entered
  const asked = Number(amount), need = Number(ch.amount);
  if (!(need > 0) || need > asked * 1.25) {
    const e = new Error(`THORChain needs ${fmt8(need)} ${from.symbol} for this order (it rounds the amount to tag your deposit). Enter ${fmt8(need)} ${from.symbol}, or pick another route.`);
    e.suggestAmount = need;
    throw e;
  }
  await verifyThorAddress({ chain: from.chain, address: ch.address });
  return { ...ch, source: "thorchain", ...(need > asked * 1.005 ? { adjustedFrom: String(amount) } : {}) };
}

// THORChain/Maya swap with a wallet: prepare and verify the instruction to be signed.
// The returned { q, memo } goes straight to the wallet; if any check fails, the wallet never opens.
export async function prepareWalletSwap({ from, to, amount, dest, slippage, isMaya, interval = 1, pause }) {
  if (isPaused(pause, isMaya ? "maya" : "thorchain")) throw new Error("Swaps are temporarily paused. Please try again later.");
  const q = isMaya
    ? await mayaQuote({ from, to, amount, dest })
    : await fetchQuote({ from: from.id, to: to.id, amount1e8: Math.round(Number(amount) * 1e8), destination: dest, interval });
  if (!q.memo || !q.inbound_address) throw new Error("Quote is missing swap instructions. Try again.");
  memoHasDest(q.memo, dest);
  memoAssetOk(q.memo, to.id, { maya: isMaya });
  // Do the address and router the wallet will use belong to the active vault according to two independent sources?
  await (isMaya ? verifyMayaAddress : verifyThorAddress)({ chain: from.chain, address: q.inbound_address, router: q.router });
  if ((q.fees?.slippage_bps || 0) > slippage) throw new Error("Price moved: impact is now above your max slippage. Lower the amount or raise max slippage.");
  const lim = withLimit(q.memo, Number(q.expected_amount_out) * (1 - slippage / 10000));
  const memo = isMaya ? lim : fitMemo(lim, from.chain);
  memoHasDest(memo, dest); // the memo the wallet will sign is checked again after it was rewritten
  memoAssetOk(memo, to.id, { maya: isMaya });
  return { q, memo };
}
