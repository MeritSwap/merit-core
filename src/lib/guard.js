// Merit safety checks: rules that run before a deposit address is shown to the user or a transaction is sent
// to the wallet for signing. If any one fails, an error is thrown and nothing is shown.
// This file is part of Merit's open-source core (AGPL-3.0, see LICENSE and ADDITIONAL-TERMS.md).
import { isValidAddress } from "./address";

export const PRICE_MOVED = "Price moved since your quote. Nothing was sent. Please review the new price.";

// 1) The deposit address must be in that chain's address format and must not be one of the user's own addresses
export function saneDeposit(ch, { chain, dest, refundAddr }) {
  if (!ch?.address || !isValidAddress(chain, ch.address)) throw new Error("Security check failed: the deposit address looks wrong. Nothing was sent. Please try again.");
  const a = String(ch.address).toLowerCase();
  if ([dest, refundAddr].some((x) => x && String(x).toLowerCase() === a)) throw new Error("Security check failed: the deposit address matches one of your own addresses. Nothing was sent.");
  return ch;
}

// 2) The THORChain/Maya instruction (memo) must pay the recipient address the user typed.
// Memo format: "<op>:<ASSET>:<DEST>[/<REFUND>]:<LIM/INT/QTY>:<AFFILIATE>:<FEE>" (op: =, s, swap, =<, ...).
// The DEST field is compared exactly. Finding the address somewhere else in the memo (for example in the
// affiliate field) is not enough: a tampered memo could pay someone else and still mention the user's address.
const SWAP_OPS = new Set(["=", "s", "swap", "=<"]);
const noBchPrefix = (s) => String(s || "").replace(/bitcoincash:/gi, "");
export function memoDest(memo) {
  const parts = noBchPrefix(memo).trim().split(":");
  if (parts.length < 3 || !SWAP_OPS.has(parts[0].toLowerCase())) return null;
  const dest = parts[2].split("/")[0].trim();
  return dest || null;
}
export function memoHasDest(memo, dest) {
  const got = memoDest(memo);
  const want = noBchPrefix(dest).trim().toLowerCase();
  if (!got || !want || got.toLowerCase() !== want) throw new Error("Security check failed: the swap instructions don't match your recipient address. Nothing was sent.");
}

// 2a) The LIM field of a THORChain/Maya memo (minimum payout, 1e8 units). Accepts THORChain's "123e4" shorthand.
// null if it can't be read.
export function memoLimit(memo) {
  const parts = noBchPrefix(memo).trim().split(":");
  if (parts.length < 4) return null;
  const m = /^(\d+)(?:e(\d{1,2}))?$/i.exec(parts[3].split("/")[0].trim());
  return m ? Number(m[1]) * 10 ** Number(m[2] || 0) : null;
}

// 2b) The amount to send must be the amount the user confirmed. A route may not quietly ask for more (the user
// would swap more than they agreed to) or less (the deposit would not match the order). Tiny formatting
// differences (0.1%) are allowed.
export function sameAmount(ch, asked) {
  const want = Number(asked), got = Number(ch?.amount);
  if (!(want > 0) || !(got > 0) || Math.abs(got - want) > want * 0.001)
    throw new Error(`Security check failed: the route asked for ${got > 0 ? got : "an unknown amount"} instead of the ${want} you confirmed. Nothing was sent. Please try again.`);
  return ch;
}

// 3) The fresh quote fetched when the address is opened must not be below the "Minimum payout" shown in the confirm window.
// Fails closed: if the route's answer or the shown quote has no usable payout amount, nothing is shown.
export const NO_PAYOUT = "Security check failed: the route didn't confirm the payout amount. Nothing was sent. Please try again.";
export function notWorse(ch, q, slippageBps) {
  const shown = Number(q?.expected_amount_out) / 1e8, got = Number(ch?.expectedOut);
  if (!(shown > 0) || !(got > 0)) throw new Error(NO_PAYOUT);
  if (got < shown * (1 - slippageBps / 10000) * 0.999) throw new Error(PRICE_MOVED);
  return ch;
}

// 3b) If the route returns its own minimum payout (Layerswap): that must not be below the minimum shown either.
// Fails closed the same way: a missing minimum is a failure.
export function minOutNotWorse(ch, q, slippageBps) {
  const shownMin = (Number(q?.expected_amount_out) / 1e8) * (1 - slippageBps / 10000), got = Number(ch?.minOut);
  if (!(shownMin > 0) || !(got > 0)) throw new Error(NO_PAYOUT);
  if (got < shownMin * 0.999) throw new Error(PRICE_MOVED);
  return ch;
}

// 4) How much does the quote lose against independent market prices (CoinGecko/NEAR)? null if there's no price.
// Protects against a broken or compromised route API presenting a very bad quote as "best".
export function valueLoss(from, to, amountIn, out) {
  if (from?.priceSrc !== "market" || to?.priceSrc !== "market" || !(from.priceUSD > 0) || !(to.priceUSD > 0)) return null;
  const inV = Number(amountIn) * from.priceUSD, outV = Number(out) * to.priceUSD;
  if (!(inV > 0) || !(outV >= 0)) return null;
  return { inV, loss: 1 - outV / inV };
}
// Warn at 5%, block at 25% (network fees can be a large share of small amounts: no blocking under $50)
export const LOSS_WARN = 0.05, LOSS_BLOCK = 0.25, LOSS_BLOCK_MIN_USD = 50;
export const lossBlocks = (v) => !!(v && v.loss > LOSS_BLOCK && v.inV >= LOSS_BLOCK_MIN_USD);
