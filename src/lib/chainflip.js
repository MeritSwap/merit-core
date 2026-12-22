import { sameAddr } from "./address";
import { CONFIG } from "../config";
import { qrDataUrl } from "./qr";

// Chainflip: wallet-free "deposit channel" swaps. The official SDK is loaded on first use (so it doesn't slow down page load).
// Mainnet is selected explicitly: the SDK defaults to testnet. Channels are opened through MeritSwap's own broker
// (Chainflip Broker as a Service, reached through our proxy so the key stays server-side), with no commission.
let sdkPromise = null;

// Some SDK sub-packages use Node's Buffer; it's missing in the browser, so we add it before loading
async function ensureBuffer() {
  if (!globalThis.Buffer) {
    const { Buffer } = await import("buffer");
    globalThis.Buffer = Buffer;
  }
}
function sdk() {
  if (!sdkPromise) {
    sdkPromise = ensureBuffer().then(() => import("@chainflip/sdk/swap")).then(({ SwapSDK }) => new SwapSDK({
      network: "mainnet",
      backendUrl: CONFIG.CF_BACKEND,
      rpcUrl: new URL(CONFIG.CF_RPC, window.location.origin).toString(),
      broker: { url: new URL(CONFIG.CF_BROKER, window.location.origin).toString() },
    })).catch((e) => { sdkPromise = null; throw e; });
  }
  return sdkPromise;
}

// THORChain chain code -> Chainflip chain name
const CHAIN = { BTC: "Bitcoin", ETH: "Ethereum", SOL: "Solana", TRON: "Tron", BSC: "Bsc", ARB: "Arbitrum" };

let assetsPromise = null;
export function cfAssets() {
  if (!assetsPromise) assetsPromise = sdk().then((s) => s.getAssets()).catch((e) => { assetsPromise = null; throw e; });
  return assetsPromise;
}

// Same chain + same symbol + (for tokens) same contract address; otherwise no match
function match(list, a) {
  const chain = CHAIN[a.chain];
  if (!chain) return null;
  return list.find((x) => x.chain === chain && x.symbol.toUpperCase() === a.symbol.toUpperCase() &&
    (a.address ? (x.contractAddress || "").toLowerCase() === a.address.toLowerCase() : !x.contractAddress)) || null;
}

// THORChain asset ids supported by Chainflip (to show them as wallet-free payable in the picker)
export async function cfSupportedIds(assets) {
  const list = await cfAssets();
  return new Set(assets.filter((a) => match(list, a)).map((a) => a.id));
}

// "1.5" -> 1500000000n (decimals = 9)
const toBase = (amount, dec) => {
  const [i, f = ""] = String(amount).split(".");
  return BigInt(i || "0") * 10n ** BigInt(dec) + BigInt((f + "0".repeat(dec)).slice(0, dec) || "0");
};
const fromBase = (v, dec) => Number(BigInt(v)) / 10 ** dec;
// The UI works in 1e8 units like THORChain
const to1e8 = (v, dec) => String((BigInt(v) * 10n ** 8n) / 10n ** BigInt(dec));

// Converts a quote to the common format the UI uses
// When the SDK fails before it can quote ("Failed to fetch network info"), ask Chainflip's backend why:
// during maintenance it answers 503 with a message. The user then sees that instead of the SDK's internal error.
async function whyDown(e) {
  if (!/network info|fetch/i.test(e?.message || "")) return e;
  try {
    const r = await fetch(`${CONFIG.CF_BACKEND}/api/networkInfo`);
    if (r.status === 503) {
      const j = await r.json().catch(() => ({}));
      return Object.assign(new Error(/maintenance/i.test(j.message || "") ? "Chainflip is down for maintenance right now." : "Chainflip is temporarily unavailable."), { paused: true });
    }
  } catch { /* keep the original error */ }
  return e;
}

export const cfQuote = (args) => cfQuoteRaw(args).catch(async (e) => { throw await whyDown(e); });
async function cfQuoteRaw({ from, to, amount }) {
  const list = await cfAssets();
  const fa = match(list, from), ta = match(list, to);
  if (!fa || !ta) { const e = new Error("Pair not supported on Chainflip"); e.unsupported = true; throw e; }
  const base = toBase(amount, fa.decimals);
  if (base < BigInt(fa.minimumSwapAmount)) {
    return { source: "chainflip", belowMinOnly: true, recommended_min_amount_in: to1e8(fa.minimumSwapAmount, fa.decimals) };
  }
  if (fa.maximumSwapAmount && base > BigInt(fa.maximumSwapAmount)) throw new Error(`Chainflip maximum is ${fromBase(fa.maximumSwapAmount, fa.decimals)} ${fa.symbol}`);
  const s = await sdk();
  // The broker's operating fee is part of the quote, so the amount shown is what the channel will pay out
  const res = await s.getQuoteV2({ srcChain: fa.chain, srcAsset: fa.symbol, destChain: ta.chain, destAsset: ta.symbol, amount: base.toString(), brokerCommissionBps: CONFIG.CF_BROKER_FEE_BPS });
  // Of the quotes that can be opened with a deposit channel, the one with the highest output
  const usable = (res.quotes || []).filter((q) => !q.isVaultSwap && !q.isOnChain && !q.ccmParams);
  const best = usable.sort((a, b) => (BigInt(b.egressAmount) > BigInt(a.egressAmount) ? 1 : -1))[0];
  if (!best) throw new Error("No Chainflip route for this pair right now");
  return {
    source: "chainflip",
    raw: best, srcDecimals: fa.decimals,
    expected_amount_out: to1e8(best.egressAmount, ta.decimals),
    fees: null, // fees are included in the rate; they come in different assets so they aren't summed into one line
    total_swap_seconds: best.estimatedDurationSeconds,
    recommended_min_amount_in: to1e8(fa.minimumSwapAmount, fa.decimals),
    lowLiquidity: !!best.lowLiquidityWarning,
    dca: best.type === "DCA",
  };
}

// Opens a deposit channel: the user sends to this address and Chainflip does the rest.
// If the price falls below the minimum or time runs out, the funds are refunded to refundAddress.
export async function cfOpenChannel({ quote, destAddress, refundAddress, slippageBps }) {
  const s = await sdk().catch(async (e) => { throw await whyDown(e); });
  const r = await s.requestDepositAddressV2({
    quote: quote.raw,
    destAddress,
    // MeritSwap's own commission: none. The broker adds only its operating fee, already in the quote.
    brokerCommissionBps: 0,
    fillOrKillParams: {
      refundAddress,
      slippageTolerancePercent: slippageBps / 100,
      retryDurationMinutes: quote.raw.recommendedRetryDurationMinutes || 10,
    },
  });
  // Security: was the channel opened for our recipient address?
  if (!r?.depositAddress) throw new Error("Chainflip didn't return a deposit address. Try again.");
  // The SDK's answer repeats our own request, so it proves nothing. The channel is read back from Chainflip
  // and must pay our recipient, refund to our address and swap the picked coins. Fail closed if it can't be read.
  await cfCheckChannel(s, r, { quote, destAddress, refundAddress, slippageBps });
  const toDataURL = qrDataUrl;
  const qr = await toDataURL(r.depositAddress, { margin: 1, width: 240 });
  const now = Date.now();
  const chExpiry = Number(r.estimatedDepositChannelExpiryTime) || now + 30 * 60_000;
  return {
    source: "chainflip",
    id: r.depositChannelId,
    address: r.depositAddress,
    amount: String(fromBase(quote.raw.depositAmount, quote.srcDecimals)),
    qr,
    // Price protection is fixed at opening; waiting too long gets a refund. Shown to the user for at most 30 min.
    expiresAt: Math.min(chExpiry, now + 30 * 60_000),
    createdAt: now,
  };
}

const sleep = (ms) => new Promise((ok) => setTimeout(ok, ms));
// A deposit channel's status, read from Chainflip (used to check tracking links opened from elsewhere).
// false if Chainflip doesn't know this channel id, null if it can't be reached.
export async function cfChannelStatus(id) {
  if (!/^\d+-[A-Za-z]+-\d+$/.test(String(id))) return false;
  const s = await sdk().catch(() => null);
  if (!s) return null;
  try { return (await s.getStatusV2({ id: String(id) })) || null; }
  catch (e) { return /not found|404/i.test(e?.message || "") ? false : null; }
}

// A channel opened through the broker shows up in Chainflip's swap service only once it is indexed, usually 10 to 20 s
// later and longer when the chain is busy: it is looked up for up to about 45 s before giving up (fail closed).
export async function cfCheckChannel(s, r, { quote, destAddress, refundAddress, slippageBps }, tries = 16, wait = 3000) {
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
  // Price protection: the channel's minimum price must not be lower than the quote minus the user's slippage
  const rate = (Number(quote.expected_amount_out) / 1e8) / (Number(q.depositAmount) / 10 ** Number(quote.srcDecimals));
  const minPrice = Number(fok?.minPrice);
  if (rate > 0 && !(minPrice >= rate * (1 - slippageBps / 10000) * 0.98)) throw bad("the channel's price protection is lower than you set");
  return st;
}

// Status: converted to the { status, type, in, out } format the UI expects; null if no deposit
export async function cfStatus(id) {
  const s = await sdk();
  const st = await s.getStatusV2({ id });
  if (!st || st.state === "WAITING") return null;
  // Success if completed and the output was sent (even with a partial refund); refund if no output and a refund exists
  const finished = st.state === "COMPLETED" || st.state === "FAILED";
  const success = finished && !!st.swapEgress && st.state === "COMPLETED";
  const refund = finished && !success;
  return {
    status: success ? "success" : refund ? "refund" : "pending",
    type: refund ? "refund" : "swap",
    in: [{ txID: st.deposit?.txRef || "" }],
    out: [{ txID: st.swapEgress?.txRef || st.refundEgress?.txRef || "" }],
    explorer: `https://scan.chainflip.io/swaps/${st.swapId}`,
  };
}

export const cfChannelUrl = (id) => `https://scan.chainflip.io/channels/${id}`;
