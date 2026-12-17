import { CONFIG } from "../config";
import { sameAddr } from "./address";
import { qrDataUrl } from "./qr";

// Relay: wallet-free bridge/swap with a deposit address (useDepositAddress). Between EVM and Solana within seconds.
// Requests go through the /api/relay proxy; the key (x-api-key) is added on the server.
const API = CONFIG.RELAY_API;

async function call(path, body) {
  const r = await fetch(`${API}/${path}`, body
    ? { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify(body) }
    : undefined);
  const j = await r.json().catch(() => ({}));
  if (!r.ok) throw Object.assign(new Error(j.message || `Relay request failed (${r.status})`), { status: r.status, code: j.errorCode });
  return j;
}

// THORChain chain code -> Relay chain id
const CHAIN = { ETH: 1, BSC: 56, BASE: 8453, ARB: 42161, AVAX: 43114, HOOD: 4663, HYPE: 999, BTC: 8253038, TRON: 728126428, SOL: 792703809 };
const EVM = new Set([1, 56, 8453, 42161, 43114, 4663, 999]);
// Relay writes some symbols with special characters (USD₮0); they're converted to plain letters for comparison
const sym = (s) => (s || "").replace(/₮/g, "T").toUpperCase();

let metaPromise = null;
// Chains + each chain's currencies (those suitable for deposits are marked separately)
function meta() {
  if (!metaPromise) {
    metaPromise = (async () => {
      const { chains } = await call("chains");
      const byId = Object.fromEntries((chains || []).filter((c) => !c.disabled).map((c) => [c.id, c]));
      const ids = Object.values(CHAIN).filter((id) => byId[id]);
      const lists = await Promise.all(ids.map(async (id) => {
        const [all, dep] = await Promise.all([
          call("currencies/v2", { chainIds: [id], verified: true, limit: 100 }).catch(() => []),
          call("currencies/v2", { chainIds: [id], verified: true, limit: 100, depositAddressOnly: true }).catch(() => []),
        ]);
        return [id, { all, dep }];
      }));
      return { byId, cur: Object.fromEntries(lists) };
    })().catch((e) => { metaPromise = null; throw e; });
  }
  return metaPromise;
}

// Chains and currencies with only the fields used here, small enough to store (engine.js snapshot)
export async function relayMetaSlim() {
  const m = await meta();
  const cur = (l) => (l || []).map((c) => ({ address: c.address, symbol: c.symbol, decimals: c.decimals }));
  const ids = new Set(Object.values(CHAIN));
  return {
    byId: Object.fromEntries(Object.entries(m.byId).filter(([id]) => ids.has(Number(id))).map(([id, c]) => [id, { id: c.id, currency: { address: c.currency?.address || "" } }])),
    cur: Object.fromEntries(Object.entries(m.cur).map(([id, v]) => [id, { all: cur(v.all), dep: cur(v.dep) }])),
  };
}
// Server: chains and currencies from a stored snapshot, so a request doesn't fetch them again
export function relaySeed(m) { if (m && m.byId && m.cur) metaPromise = Promise.resolve(m); }

// THORChain asset -> Relay currency (address case as in Relay; it matters on Solana/Tron)
function resolve(m, a, forDeposit) {
  // Small token ("Trending"/search results in the coin list): buy only. Relay opens deposit addresses only
  // for major coins ("Deposit addresses only supported for major tokens"), so paying is done with a wallet.
  if (a?.lt) return forDeposit || !m.byId[a.chainId] ? null : { chainId: a.chainId, address: a.token.address, decimals: a.decimals, chain: m.byId[a.chainId] };
  const id = CHAIN[a.chain];
  const chain = m.byId[id];
  if (!chain) return null;
  const list = forDeposit ? m.cur[id]?.dep : m.cur[id]?.all;
  const want = a.address ? a.address.toLowerCase() : chain.currency.address.toLowerCase();
  const c = (list || []).find((x) => (x.address || "").toLowerCase() === want && sym(x.symbol) === sym(a.symbol));
  return c ? { chainId: id, address: c.address, decimals: c.decimals, chain } : null;
}

// Token info for the major coin received in a wallet-paid swap (lib/tokens.js): from Relay's currency record
export async function relayTokenFor(a) {
  if (a?.lt) return a.token;
  const m = await meta();
  const r = resolve(m, a, false);
  if (!r) throw Object.assign(new Error(`${a.symbol} on this network can't be bought with a wallet swap here.`), { unsupported: true });
  return { chainId: r.chainId, address: r.address, decimals: Number(r.decimals), symbol: a.symbol, name: a.symbol, native: !a.address, verified: true, logo: "" };
}

export async function relaySupportedIds(assets) {
  const m = await meta();
  return {
    origin: new Set(assets.filter((a) => resolve(m, a, true)).map((a) => a.id)),
    dest: new Set(assets.filter((a) => resolve(m, a, false)).map((a) => a.id)),
  };
}

const toBase = (amount, dec) => {
  const [i, f = ""] = String(amount).split(".");
  return BigInt(i || "0") * 10n ** BigInt(dec) + BigInt((f + "0".repeat(dec)).slice(0, dec) || "0");
};
const to1e8 = (v, dec) => String((BigInt(v) * 10n ** 8n) / 10n ** BigInt(dec));

// If there's no user address in the preview, a placeholder address is used (price only; a real swap always uses the user's address).
// The Solana/Tron/Bitcoin placeholders were derived from the hash of a fixed string: not contracts, nobody holds their keys.
const PLACEHOLDER = {
  792703809: "Fh79eDo3NvuDUDDyV9ujBg8SjBT2CCpTf8CUucMKQuo3", // Solana
  728126428: "TBTnXud52DJ3GAD7eR2P7BDVkzUGZJMi7h",           // Tron
  8253038: "bc1qg3g8m2uwewjv5t0x2ggtv9p05glzf3kueeggef",   // Bitcoin
};
// Everything outside the known non-EVM chains is EVM (small token networks: Polygon, Optimism…)
// EVM placeholder: the same one near.js uses. Relay rejects the 0x…dEaD burn address as a refund address
// for deposit-address quotes (seen live 2026-12-11).
const EVM_PH = "0xCfaD270c9a0B9a4757E9D8C7C2c0d51bfE8F270D";
const placeholder = (c) => (EVM.has(c.chainId) ? EVM_PH : PLACEHOLDER[c.chainId] || EVM_PH);

function body({ fa, ta, amount, dest, refundAddr, strict, gas, appFee, slippageBps }) {
  return {
    user: refundAddr || placeholder(fa),
    originChainId: fa.chainId, originCurrency: fa.address,
    destinationChainId: ta.chainId, destinationCurrency: ta.address,
    tradeType: "EXACT_INPUT",
    amount: toBase(amount, fa.decimals).toString(),
    recipient: dest || placeholder(ta),
    useDepositAddress: true,
    // Referrer tag so our volume also shows up on Relay's side (not a fee)
    referrer: "meritswap.com",
    refundTo: refundAddr || placeholder(fa),
    ...(strict ? { strict: true } : {}),
    // The user's max slippage. Without it Relay picks its own (2% was seen live), so the swap could pay less than
    // the minimum MeritSwap showed.
    ...(slippageBps != null ? { slippageTolerance: String(Math.round(slippageBps)) } : {}),
    // Gas on the destination chain: Relay also sends the native coin (e.g. ETH) from a small part of the amount (default ~$2)
    ...(gas ? { topupGas: true } : {}),
    // Integrator fee (API only, never on meritswap.com): Relay keeps it for the integrator's EVM claim address
    ...(appFee ? { appFees: [{ recipient: appFee.recipient, fee: String(appFee.bps) }] } : {}),
  };
}

function friendly(e) {
  const msg = e.message || "";
  if (/invalid address/i.test(msg) && /recipient|chain/i.test(msg)) return new Error("That recipient address isn't valid for this chain.");
  if (/no routes/i.test(msg)) return Object.assign(new Error("No Relay route for this pair"), { unsupported: true });
  return e;
}

export async function relayQuote({ from, to, amount, dest, gas, appFee }) {
  const m = await meta();
  const fa = resolve(m, from, true), ta = resolve(m, to, false);
  if (!fa || !ta) { const e = new Error("Pair not supported on Relay"); e.unsupported = true; throw e; }
  try {
    const q = await call("quote/v2", body({ fa, ta, amount, dest, gas, appFee }));
    const d = q.details || {};
    if (gas && !d.currencyGasTopup) { const e = new Error("Relay can't add gas on this pair"); e.unsupported = true; throw e; }
    return {
      source: "relay",
      expected_amount_out: to1e8(d.currencyOut.amount, ta.decimals),
      fees: null, // fees are included in the rate
      total_swap_seconds: d.timeEstimate,
      amountInUsd: Number(d.currencyIn?.amountUsd) || 0,
      amountOutUsd: Number(d.currencyOut?.amountUsd) || 0,
      gasTopup: gasOf(d),
    };
  } catch (e) { throw friendly(e); }
}

// Gas package: { amount, usd, symbol } (as returned by Relay, in human-readable units)
function gasOf(d) {
  const g = d?.currencyGasTopup;
  if (!g?.amount) return null;
  const dec = Number(g.currency?.decimals ?? 18);
  return { amount: Number(BigInt(g.amount)) / 10 ** dec, usd: Number(g.amountUsd) || 0, symbol: g.currency?.symbol || "" };
}

// Real swap: single-use (strict) deposit address. If the swap fails, the funds go back to refundAddr.
export async function relayOpen({ from, to, amount, dest, refundAddr, gas, appFee, slippageBps }) {
  const m = await meta();
  const fa = resolve(m, from, true), ta = resolve(m, to, false);
  if (!fa || !ta) throw new Error("Pair not supported on Relay");
  let q;
  if (!(typeof slippageBps === "number" && slippageBps >= 0 && slippageBps <= 10000)) throw new Error("Security check failed: no max slippage was set. Nothing was sent.");
  try { q = await call("quote/v2", body({ fa, ta, amount, dest, refundAddr, strict: true, gas, appFee, slippageBps })); } catch (e) { throw friendly(e); }
  const dep = q.steps?.find((s) => s.depositAddress)?.depositAddress;
  const address = typeof dep === "string" ? dep : dep?.address;
  if (!address) throw new Error("Relay didn't return a deposit address. Try again.");
  // Security: is the quote for our recipient address?
  // Fail closed: a quote without a recipient can't be checked, so it isn't used.
  const d = q.details || {};
  if (!sameAddr(d.recipient, dest)) throw new Error("Security check failed: the quote's recipient doesn't match yours. Nothing was sent.");
  // The quote must be for the coins and networks the user picked (fail closed if Relay doesn't say)
  const cur = (x) => x?.currency || {};
  const same = (c, want) => Number(c.chainId) === Number(want.chainId) && String(c.address || "").toLowerCase() === String(want.address || "").toLowerCase();
  if (!same(cur(d.currencyIn), fa) || !same(cur(d.currencyOut), ta)) throw new Error("Security check failed: the quote is for a different coin or network. Nothing was sent.");
  // The amount to send comes from Relay's answer only; sameAmount() then compares it with what the user confirmed
  if (!(Number(d.currencyIn?.amountFormatted) > 0)) throw new Error("Security check failed: Relay didn't confirm the amount to send. Nothing was sent.");
  // The swap's guaranteed minimum must fit the user's max slippage (fail closed if Relay doesn't say)
  const outAmt = Number(d.currencyOut?.amountFormatted), minRaw = String(d.currencyOut?.minimumAmount ?? "");
  const minOut = /^\d+$/.test(minRaw) ? Number(minRaw) / 10 ** ta.decimals : NaN;
  if (!(outAmt > 0) || !(minOut > 0) || minOut < outAmt * (1 - slippageBps / 10000) * 0.999)
    throw new Error("Security check failed: the swap's minimum payout is lower than you set. Nothing was sent.");
  // If gas was requested it must really be in the quote (otherwise the user ends up without gas)
  if (gas && !q.details?.currencyGasTopup) throw new Error("Relay couldn't add gas to this swap. Nothing was sent. Turn off \"Arrive with gas\" and try again.");
  // App fee: none unless an integrator asked for one through the API, and then exactly that share of the input
  const app = q.fees?.app, appAmt = BigInt(/^\d+$/.test(String(app?.amount ?? "0")) ? String(app?.amount ?? "0") : "-1");
  if (appAmt < 0n) throw new Error("Security check failed: Relay returned an unreadable app fee. Nothing was sent.");
  if (!appFee && appAmt > 0n) throw new Error("Security check failed: the swap carries a fee you didn't confirm. Nothing was sent.");
  if (appFee) {
    const want = (toBase(amount, fa.decimals) * BigInt(appFee.bps)) / 10_000n;
    const slack = want / 1000n + 1n;
    if (!same(cur(app), fa) || appAmt < want - slack || appAmt > want + slack)
      throw new Error("Security check failed: the integrator fee doesn't match what was quoted. Nothing was sent.");
  }
  const toDataURL = qrDataUrl;
  const qr = await toDataURL(address, { margin: 1, width: 240 });
  const now = Date.now();
  return {
    source: "relay",
    gasTopup: gasOf(q.details),
    id: q.requestId || address,
    address,
    // MeritSwap's seal for this deposit address (from the proxy): lets a tracking link opened elsewhere be checked
    ...(typeof q.merit_seal === "string" && /^[A-Za-z0-9_-]{24}$/.test(q.merit_seal) ? { seal: q.merit_seal } : {}),
    amount: String(d.currencyIn.amountFormatted),
    qr,
    // The price changes over time; shown to the user for at most 30 min
    expiresAt: now + 30 * 60_000,
    createdAt: now,
    expectedOut: Number(q.details?.currencyOut?.amountFormatted) || 0,
  };
}

// Status: requests from the same deposit address -> { status, type, in, out, explorer, outAmount }; null if no deposit
export async function relayStatus(depositAddress, to, dest) {
  const j = await call(`requests/v3?depositAddress=${encodeURIComponent(depositAddress)}`);
  // Security: if Relay ignores the filter, someone else's swap must not count as "completed"
  // An entry must name this deposit address. One without it counts only if it also pays our recipient.
  const r = (j.requests || []).find((x) => x.depositAddress ? sameAddr(x.depositAddress, depositAddress) : !!dest && sameAddr(x.recipient, dest));
  if (!r || r.status === "waiting") return null;
  const success = r.status === "success";
  const refund = r.status === "refund" || r.status === "refunded" || r.status === "failure";
  const outTx = r.data?.outTxs?.[0], inTx = r.data?.inTxs?.[0];
  // The amount actually received: the recipient's balance change in the output transaction (Relay doesn't provide "metadata")
  let outAmount;
  if (success && to) {
    try {
      const rec = String(r.recipient || "").toLowerCase();
      const ch = (outTx?.stateChanges || []).find((c) => String(c.address).toLowerCase() === rec && BigInt(c.change?.balanceDiff || 0) > 0n);
      const ta = ch && resolve(await meta(), to, false);
      if (ta) outAmount = Number(BigInt(ch.change.balanceDiff)) / 10 ** ta.decimals;
    } catch { /* if the amount can't be shown, the estimate stays */ }
  }
  return {
    status: success ? "success" : refund ? "refund" : "pending",
    type: refund ? "refund" : "swap",
    in: [{ txID: inTx?.txHash || inTx?.hash || "" }],
    out: [{ txID: outTx?.txHash || outTx?.hash || "" }],
    explorer: r.id ? `https://relay.link/transaction/${r.id}` : "https://relay.link/",
    outAmount,
  };
}
