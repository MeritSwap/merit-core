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
import { saneDeposit, memoHasDest, notWorse, minOutNotWorse } from "./guard";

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
  const base = { from, to, dest, refundAddr };

  if (src === "relay") return { ...notWorse(sane(await relayOpen({ from, to, amount: amt, dest, refundAddr, gas })), q, slippage), ...base, quote: q };
  if (src === "bob") return { ...notWorse(sane(await bobOpen({ from, to, amount: amt, dest, refundAddr, slippageBps: slippage })), q, slippage), ...base, quote: q };
  if (src === "near") return { ...notWorse(sane(await nearOpen({ from, to, amount: amt, dest, refundAddr, slippageBps: slippage })), q, slippage), ...base, quote: q };
  if (src === "layerswap") {
    const ch = minOutNotWorse(sane(await layerswapOpen({ from, to, amount: amt, dest, refundAddr, slippageBps: slippage })), q, slippage);
    return { ...ch, ...base, quote: q };
  }
  if (src === "chainflip") {
    // Open the channel with a fresh quote (price protection is set from this quote)
    const cq = await cfQuote({ from, to, amount: amt });
    if (cq.belowMinOnly) throw new Error(`Minimum for Chainflip is ${fmt8(Number(cq.recommended_min_amount_in) / 1e8)} ${from.symbol}`);
    const ch = sane(await cfOpenChannel({ quote: cq, destAddress: dest, refundAddress: refundAddr, slippageBps: slippage }));
    return { ...ch, ...base, expectedOut: Number(cq.expected_amount_out) / 1e8, quote: cq };
  }
  if (src === "thorchain") {
    if (await isMemolessHalted()) throw memolessHaltedError("Wallet-free swaps are paused by THORChain right now. Please try again later.");
    // Fresh price + memo with the recipient address
    const tq = await fetchQuote({ from: from.id, to: to.id, amount1e8: Math.round(Number(amt) * 1e8), destination: dest, interval: q?.streamInterval || 1 });
    if (!tq.memo) throw new Error("Quote is missing swap instructions. Try again.");
    memoHasDest(tq.memo, dest);
    if ((tq.fees?.slippage_bps || 0) > slippage) throw new Error("Price moved: impact is now above your max slippage. Lower the amount or raise max slippage.");
    // Minimum to receive: expected output minus slippage. If it falls below, THORChain refunds the swap.
    const memo = withLimit(tq.memo, Number(tq.expected_amount_out) * (1 - slippage / 10000));
    const ch = sane(await createDepositChannel({ asset: from.id, memo, amount: amt, dest }));
    // Is the address the active vault address according to two independent THORChain sources?
    await verifyThorAddress({ chain: from.chain, address: ch.address });
    return { ...ch, source: "thorchain", from, to, dest, expectedOut: Number(tq.expected_amount_out) / 1e8, quote: tq };
  }
  throw new Error("This route can't be used without a wallet.");
}

// Limit order channel: the target price is written into the memo/order, the user sends to the deposit address
export async function openLimitChannel({ src, from, to, amount, price, dest, refundAddr, ttlMs, pause }) {
  if (pause?.paused || !src) throw new Error("Limit orders are unavailable right now.");
  const sane = (ch) => saneDeposit(ch, { chain: from.chain, dest, refundAddr });
  if (src === "near") return sane(await nearLimitOpen({ from, to, amount, price, dest, refundAddr, ttlMs }));
  if (await isMemolessHalted()) throw new Error("Wallet-free orders are paused by THORChain right now. Please try again later.");
  const q = await thorLimitQuote({ from, to, amount, price, dest });
  const memo = withTtl(q.memo, thorTtlBlocks(ttlMs));
  memoHasDest(memo, dest);
  const ch = sane(await createDepositChannel({ asset: from.id, memo, amount, dest }));
  await verifyThorAddress({ chain: from.chain, address: ch.address });
  return { ...ch, source: "thorchain" };
}

// THORChain/Maya swap with a wallet: prepare and verify the instruction to be signed.
// The returned { q, memo } goes straight to the wallet; if any check fails, the wallet never opens.
export async function prepareWalletSwap({ from, to, amount, dest, slippage, isMaya, interval = 1 }) {
  const q = isMaya
    ? await mayaQuote({ from, to, amount, dest })
    : await fetchQuote({ from: from.id, to: to.id, amount1e8: Math.round(Number(amount) * 1e8), destination: dest, interval });
  if (!q.memo || !q.inbound_address) throw new Error("Quote is missing swap instructions. Try again.");
  memoHasDest(q.memo, dest);
  // Do the address and router the wallet will use belong to the active vault according to two independent sources?
  await (isMaya ? verifyMayaAddress : verifyThorAddress)({ chain: from.chain, address: q.inbound_address, router: q.router });
  if ((q.fees?.slippage_bps || 0) > slippage) throw new Error("Price moved: impact is now above your max slippage. Lower the amount or raise max slippage.");
  const lim = withLimit(q.memo, Number(q.expected_amount_out) * (1 - slippage / 10000));
  return { q, memo: isMaya ? lim : fitMemo(lim, from.chain) };
}
