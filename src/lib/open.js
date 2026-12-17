// MeritSwap swap opening: after the user confirms, this code opens the deposit channel for each route or prepares
// the wallet transaction. The guard.js checks run on every path; THORChain/Maya vault addresses are additionally
// verified against two independent sources (verify.js). The UI only calls these functions.
// This file is part of MeritSwap's open-source core (AGPL-3.0, see LICENSE and ADDITIONAL-TERMS.md).
import { isMemolessHalted, fetchQuote, createDepositChannel, withLimit, fitMemo } from "./thor";
import { verifyThorAddress, verifyMayaAddress } from "./verify";
import { mayaQuote } from "./maya";
import { cfQuote, cfOpenChannel } from "./chainflip";
import { thorLimitQuote, withTtl, thorTtlBlocks, nearLimitOpen } from "./limit";
import { saneDeposit, memoHasDest, memoAssetOk, memoLimit } from "./guard";
import { openDeposit, checkRegistered, isPaused, fmt8 } from "./deposit";

// Open a deposit channel for a route. amt: the amount going to that route (called separately for each part of a split).
// q: the quote the user saw in the confirm window. The channel is returned only if it passed every check (deposit.js).
export function openChannel(args) {
  return openDeposit(args, { cfQuote, cfOpenChannel });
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
