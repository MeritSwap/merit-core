// Opening a swap on a route that gives the user a deposit address: THORChain (wallet-free), NEAR Intents, Relay,
// BOB Gateway, Layerswap, Rift and Chainflip. Shared by the site (open.js) and the public API (engine.js), so both run
// exactly the same checks. Chainflip's SDK is large, so its functions are passed in by the caller that needs them.
// This file is part of MeritSwap's open-source core (AGPL-3.0, see LICENSE and ADDITIONAL-TERMS.md).
import { isMemolessHalted, fetchQuote, createDepositChannel, withLimit, thornameActive } from "./thor";
import { verifyThorAddress } from "./verify";
import { nearOpen } from "./near";
import { relayOpen } from "./relay";
import { bobOpen } from "./bob";
import { layerswapOpen } from "./layerswap";
import { riftOpen } from "./rift";
import { saneDeposit, sameAmount, memoHasDest, memoAssetOk, memoLimit, notWorse, minOutNotWorse } from "./guard";

// The memo registered with THORChain's wallet-free service is the one that really runs: it must pay the user,
// buy the picked coin, add no fee and keep at least the minimum payout we set.
export function checkRegistered(ch, to, dest, minLim, affiliate = null) {
  memoHasDest(ch.memo, dest);
  memoAssetOk(ch.memo, to.id, { affiliate });
  const lim = memoLimit(ch.memo);
  if (!(minLim > 0) || !(lim >= minLim * 0.999) || lim > minLim * 1.001) throw new Error("Security check failed: the swap's minimum payout changed. Nothing was sent.");
  return ch;
}

export const isPaused = (pause, src) => !!(pause?.paused || pause?.sources?.includes(src));
export const fmt8 = (v) => Number(v || 0).toLocaleString("en-US", { maximumFractionDigits: 8 });

// If THORChain has paused wallet-free (memoless) deposits: the UI switches to "paused" with this flag
function memolessHaltedError(msg) {
  const e = new Error(msg);
  e.memolessHalted = true;
  return e;
}

// Open a deposit channel for a route. amt: the amount going to that route (called separately for each part of a split).
// q: the quote the user saw in the confirm window. The channel is returned only if it passed every check.
// cf: { cfQuote, cfOpenChannel } from chainflip.js (site) or chainflipapi.js (public API), only needed for the Chainflip route.
// appFee: { recipient, bps } for an integrator fee asked through the API (any route); never set on meritswap.com.
export async function openDeposit({ src, amt, q, from, to, dest, refundAddr, slippage, pause, gas = false, appFee = null }, cf = null) {
  if (appFee && !["near", "relay", "thorchain", "bob", "rift", "chainflip", "layerswap"].includes(src)) throw new Error("This route can't carry an integrator fee.");
  if (isPaused(pause, src)) throw new Error("Swaps are temporarily paused. Please try again later.");
  const sane = (ch) => saneDeposit(ch, { chain: from.chain, dest, refundAddr });
  // Every route except THORChain (which rounds on purpose, handled below) must ask for exactly the confirmed amount
  const exact = (ch) => sameAmount(sane(ch), amt);
  const base = { from, to, dest, refundAddr };

  if (src === "relay") return { ...notWorse(exact(await relayOpen({ from, to, amount: amt, dest, refundAddr, gas, appFee, slippageBps: slippage })), q, slippage), ...base, quote: q };
  if (src === "bob") return { ...notWorse(exact(await bobOpen({ from, to, amount: amt, dest, refundAddr, slippageBps: slippage, appFee })), q, slippage), ...base, quote: q };
  // NEAR Intents: a confidential quote (q.conf) opens a confidential deposit, so the swap runs where it was priced.
  // If NEAR won't open it confidentially for this recipient, a normal deposit is opened instead; the payout check below
  // still compares it with the amount the user confirmed, so it can't pay less than that allows.
  if (src === "near") {
    const open = (confidential) => nearOpen({ from, to, amount: amt, dest, refundAddr, slippageBps: slippage, confidential, appFee });
    let conf = !!q?.conf, ch;
    try { ch = await open(conf); } catch (e) { if (!conf) throw e; conf = false; ch = await open(false); }
    return { ...notWorse(exact(ch), q, slippage), ...base, quote: q, ...(conf ? { conf: true } : {}) };
  }
  if (src === "layerswap") {
    const ch = minOutNotWorse(exact(await layerswapOpen({ from, to, amount: amt, dest, refundAddr, slippageBps: slippage, appFee })), q, slippage);
    return { ...ch, ...base, quote: q };
  }
  // Rift: the order is opened from a fresh quote; that quote must not be below the minimum the user confirmed
  if (src === "rift") return { ...notWorse(exact(await riftOpen({ from, to, amount: amt, dest, refundAddr, appFee })), q, slippage), ...base, quote: q };
  if (src === "chainflip") {
    if (!cf) throw new Error("This route isn't available here.");
    const { cfQuote, cfOpenChannel } = cf;
    // Open the channel with a fresh quote (price protection is set from this quote)
    const cq = await cfQuote({ from, to, amount: amt, ...(appFee ? { appFee } : {}) });
    if (cq.belowMinOnly) throw new Error(`Minimum for Chainflip is ${fmt8(Number(cq.recommended_min_amount_in) / 1e8)} ${from.symbol}`);
    // The fresh quote must not be below the minimum the user confirmed (same rule as every other route)
    notWorse({ expectedOut: Number(cq.expected_amount_out) / 1e8 }, q, slippage);
    const ch = exact(await cfOpenChannel({ quote: cq, destAddress: dest, refundAddress: refundAddr, slippageBps: slippage, ...(appFee ? { appFee } : {}) }));
    return { ...ch, ...base, expectedOut: Number(cq.expected_amount_out) / 1e8, quote: cq };
  }
  if (src === "thorchain") {
    if (await isMemolessHalted()) throw memolessHaltedError("Wallet-free swaps are paused by THORChain right now. Please try again later.");
    // Integrator fee: paid by THORChain to the app's THORName, which must still be active
    const thorAff = appFee ? { name: appFee.recipient, bps: appFee.bps } : null;
    if (thorAff && !(await thornameActive(thorAff.name))) throw new Error("The integrator's THORName isn't active, so this swap can't carry its fee. Nothing was sent.");
    // Fresh price + memo with the recipient address
    const tq = await fetchQuote({ from: from.id, to: to.id, amount1e8: Math.round(Number(amt) * 1e8), destination: dest, interval: q?.streamInterval || 1, affiliate: thorAff });
    if (!tq.memo) throw new Error("Quote is missing swap instructions. Try again.");
    memoHasDest(tq.memo, dest);
    memoAssetOk(tq.memo, to.id, { affiliate: thorAff });
    // The fresh quote must not be below the minimum the user confirmed (same rule as every other route)
    notWorse({ expectedOut: Number(tq.expected_amount_out) / 1e8 }, q, slippage);
    if ((tq.fees?.slippage_bps || 0) > slippage) throw new Error("Price moved: impact is now above your max slippage. Lower the amount or raise max slippage.");
    // Minimum to receive: expected output minus slippage. If it falls below, THORChain refunds the swap.
    let minLim = Number(tq.expected_amount_out) * (1 - slippage / 10000);
    let memo = withLimit(tq.memo, minLim);
    memoHasDest(memo, dest); // the rewritten memo is checked again before it is used
    let ch = checkRegistered(sane(await createDepositChannel({ asset: from.id, memo, amount: amt, dest })), to, dest, minLim, thorAff);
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
      fq = await fetchQuote({ from: from.id, to: to.id, amount1e8: Math.round(need * 1e8), destination: dest, interval: q?.streamInterval || 1, affiliate: thorAff });
      if (!fq.memo) throw new Error("Quote is missing swap instructions. Try again.");
      memoHasDest(fq.memo, dest);
      memoAssetOk(fq.memo, to.id, { affiliate: thorAff });
      notWorse({ expectedOut: Number(fq.expected_amount_out) / 1e8 }, q, slippage);
      if ((fq.fees?.slippage_bps || 0) > slippage) throw new Error("Price moved: impact is now above your max slippage. Lower the amount or raise max slippage.");
      minLim = Number(fq.expected_amount_out) * (1 - slippage / 10000);
      memo = withLimit(fq.memo, minLim);
      ch = checkRegistered(sane(await createDepositChannel({ asset: from.id, memo, amount: need, dest })), to, dest, minLim, thorAff);
      if (Number(ch.amount) > need * 1.25) throw new Error("Couldn't calculate the deposit amount. Try again.");
      ch = { ...ch, adjustedFrom: String(amt) };
    }
    // Is the address the active vault address according to two independent THORChain sources?
    await verifyThorAddress({ chain: from.chain, address: ch.address });
    return { ...ch, source: "thorchain", from, to, dest, expectedOut: Number(fq.expected_amount_out) / 1e8, quote: fq };
  }
  throw new Error("This route can't be used without a wallet.");
}

