// Reads a new Chainflip deposit channel straight from Chainflip's chain state and checks it against what the user asked
// for: recipient, refund address, coins, minimum price and fees. The state has the channel as soon as the broker answers,
// so this takes well under a second, while Chainflip's swap service lists a channel only after it was indexed.
//
// The stored record is decoded field by field. If anything is not laid out as expected (Chainflip changed its format),
// nothing is assumed: the result is "unknown" and the caller uses the swap service instead.
// This file is part of MeritSwap's open-source core (AGPL-3.0, see LICENSE and ADDITIONAL-TERMS.md).
import { blake2b } from "@noble/hashes/blake2b";
import { addressBytes, base58Bytes } from "./address";
import { CONFIG } from "../config";

// Chainflip chain -> [MeritSwap chain code, pallet, address variant]
const CHAINS = {
  Bitcoin: ["BTC", "BitcoinIngressEgress", 2], Ethereum: ["ETH", "EthereumIngressEgress", 0], Arbitrum: ["ARB", "ArbitrumIngressEgress", 3],
  Solana: ["SOL", "SolanaIngressEgress", 4], Tron: ["TRON", "TronIngressEgress", 6], Bsc: ["BSC", "BscIngressEgress", 7],
};
// "Chain.ASSET" -> [index among all assets, index on its own chain, decimals]
const ASSETS = {
  "Ethereum.ETH": [1, 0, 18], "Ethereum.FLIP": [2, 1, 18], "Ethereum.USDC": [3, 2, 6], "Ethereum.USDT": [8, 3, 6], "Ethereum.WBTC": [14, 4, 8], "Ethereum.CBBTC": [21, 5, 8],
  "Bitcoin.BTC": [5, 0, 8], "Arbitrum.ETH": [6, 0, 18], "Arbitrum.USDC": [7, 1, 6], "Arbitrum.USDT": [15, 2, 6],
  "Solana.SOL": [9, 0, 9], "Solana.USDC": [10, 1, 6], "Solana.USDT": [16, 2, 6], "Tron.TRX": [17, 0, 6], "Tron.USDT": [18, 1, 6], "Bsc.BNB": [19, 0, 18], "Bsc.USDT": [20, 1, 18],
};
const BTC_TYPES = { p2pkh: 0, p2sh: 1, p2wpkh: 2, p2wsh: 3, taproot: 4 };

// ---------- Storage key ----------
const M = (1n << 64n) - 1n;
const [P1, P2, P3, P4, P5] = [11400714785074694791n, 14029467366897019727n, 1609587929392839161n, 9650029242287828579n, 2870177450012600261n];
const rotl = (x, r) => ((x << r) | (x >> (64n - r))) & M;
const le = (b, i, n) => { let v = 0n; for (let k = n - 1; k >= 0; k--) v = (v << 8n) | BigInt(b[i + k]); return v; };
export function xxh64(b, seed = 0n) {
  const round = (acc, v) => (rotl((acc + v * P2) & M, 31n) * P1) & M;
  const n = b.length;
  let p = 0, h;
  if (n >= 32) {
    const a = [(seed + P1 + P2) & M, (seed + P2) & M, seed, (seed - P1) & M];
    for (; p + 32 <= n; p += 32) for (let k = 0; k < 4; k++) a[k] = round(a[k], le(b, p + 8 * k, 8));
    h = (rotl(a[0], 1n) + rotl(a[1], 7n) + rotl(a[2], 12n) + rotl(a[3], 18n)) & M;
    for (const v of a) h = ((h ^ round(0n, v)) * P1 + P4) & M;
  } else h = (seed + P5) & M;
  h = (h + BigInt(n)) & M;
  for (; p + 8 <= n; p += 8) h = (rotl(h ^ round(0n, le(b, p, 8)), 27n) * P1 + P4) & M;
  if (p + 4 <= n) { h = (rotl(h ^ ((le(b, p, 4) * P1) & M), 23n) * P2 + P3) & M; p += 4; }
  for (; p < n; p++) h = (rotl(h ^ ((BigInt(b[p]) * P5) & M), 11n) * P1) & M;
  h ^= h >> 33n; h = (h * P2) & M; h ^= h >> 29n; h = (h * P3) & M;
  return h ^ (h >> 32n);
}
const hex = (b) => Array.from(b, (x) => x.toString(16).padStart(2, "0")).join("");
const leHex = (v, n) => { let s = ""; for (let i = 0; i < n; i++) { s += Number(v & 255n).toString(16).padStart(2, "0"); v >>= 8n; } return s; };
const text = (s) => new TextEncoder().encode(s);
const twox128 = (s) => leHex(xxh64(text(s), 0n), 8) + leHex(xxh64(text(s), 1n), 8);

// An address as Chainflip stores it on its own chain
function scaleAddress(chain, address) {
  const b = addressBytes(CHAINS[chain]?.[0], address);
  if (!b) return null;
  return chain === "Bitcoin" ? Uint8Array.from([BTC_TYPES[b.type], ...b.hash]) : b;
}
export function channelKey(chain, depositAddress) {
  const a = scaleAddress(chain, depositAddress);
  return a && `0x${twox128(CHAINS[chain][1])}${twox128("DepositChannelLookup")}${leHex(xxh64(a), 8)}${hex(a)}`;
}

// A Chainflip account ("cF...", SS58 with prefix 2112) as 32 bytes, or null if it isn't one
export function accountBytes(a) {
  if (!/^cF[1-9A-HJ-NP-Za-km-z]{45,48}$/.test(String(a || ""))) return null;
  const d = base58Bytes(a);
  if (!d || d.length !== 36) return null;
  const sum = blake2b(Uint8Array.from([...text("SS58PRE"), ...d.slice(0, 34)]), { dkLen: 64 });
  const prefix = ((d[0] & 63) << 2) | (d[1] >> 6) | ((d[1] & 63) << 8);
  return (d[0] & 64) && prefix === 2112 && d[34] === sum[0] && d[35] === sum[1] ? d.slice(2, 34) : null;
}

// ---------- Record ----------
const bad = (why) => Object.assign(new Error(`Security check failed: ${why}. Nothing was sent.`), { channelCheck: true });
const same = (b, i, want) => i + want.length <= b.length && want.every((x, k) => b[i + k] === x);

// want: { id, depositAddress, expiryBlock, src, dest, destAddress, refundAddress, minPriceX128, exactPrice, dca, maxFeeBps,
// appFee } (appFee: { recipient: a Chainflip account, bps }, an integrator fee that must be paid on top of maxFeeBps)
// (src and dest: { chain, asset }). Returns true if the channel is exactly the one asked for, false if the record can't
// be read with certainty, and throws if it is readable but different.
export function checkRecord(record, want) {
  const m = /^0x((?:[0-9a-f]{2}){100,2000})$/.exec(String(record || ""));
  if (!m) return false;
  const b = Uint8Array.from(m[1].match(/../g), (h) => parseInt(h, 16));
  const key = (a) => `${a.chain}.${String(a.asset).toUpperCase()}`;
  const src = ASSETS[key(want.src)], dst = ASSETS[key(want.dest)];
  const deposit = scaleAddress(want.src.chain, want.depositAddress), refund = scaleAddress(want.src.chain, want.refundAddress), to = scaleAddress(want.dest.chain, want.destAddress);
  const channel = /^\d+-[A-Za-z]+-(\d+)$/.exec(want.id || "")?.[1];
  if (!src || !dst || !deposit || !refund || !to || !channel || !/^\d+$/.test(String(want.expiryBlock ?? ""))) return false;
  // owner (32 bytes), channel number, deposit address, coin sent
  let i = 32;
  if (le(b, i, 8) !== BigInt(channel)) return false;
  i += 8;
  if (!same(b, i, deposit)) return false;
  i += deposit.length;
  if (b[i++] !== src[1]) throw bad("the channel swaps different coins");
  // Then a chain-specific part of varying size, the opening block and the expiry block the broker named
  const expiry = leHex(BigInt(want.expiryBlock), 8), rest = hex(b.slice(i));
  let at = -1;
  for (let k = 16; k < rest.length - 16; k += 2) if (rest.startsWith(expiry, k)) { if (at >= 0) return false; at = k; }
  if (at < 0) return false;
  i += at / 2 + 8;
  if (b[i++] !== 0) return false; // 0: a swap channel
  if (b[i++] !== dst[0]) throw bad("the channel swaps different coins");
  if (b[i] !== CHAINS[want.dest.chain][2] || !same(b, i + 1, to)) throw bad("the channel's recipient doesn't match yours");
  i += 1 + to.length;
  // Fees: a list of { account, basis points }
  const n = b[i++];
  if (n % 4 || n > 24) return false;
  const app = want.appFee ? accountBytes(want.appFee.recipient) : null;
  if (want.appFee && !app) return false;
  let fees = 0, appFees = 0;
  for (let k = 0; k < n / 4; k++) {
    const bps = Number(le(b, i + 32, 2));
    if (app && same(b, i, app)) appFees += bps; else fees += bps;
    i += 34;
  }
  if (appFees !== (want.appFee?.bps ?? 0)) throw bad("the channel doesn't carry the integrator fee that was asked for");
  if (fees > want.maxFeeBps) throw bad("the channel carries a higher fee than the quote");
  if (b[i++] !== 0) throw bad("the channel carries a contract call");
  i += 4; // retry duration
  if (b[i] !== CHAINS[want.src.chain][2] || !same(b, i + 1, refund)) throw bad("the channel's refund address doesn't match yours");
  i += 1 + refund.length;
  if (i + 32 > b.length) return false;
  const price = le(b, i, 32);
  i += 32;
  if (want.exactPrice ? price !== want.minPriceX128 : price * 100n < want.minPriceX128 * 98n) throw bad("the channel's price protection is lower than you set");
  if (b[i++] !== 0) throw bad("the channel carries a contract call");
  if (b[i] > 1) return false;
  i += b[i] ? 3 : 1; // live price protection
  if (b[i] > 1) return false;
  const chunks = b[i] ? [Number(le(b, i + 1, 4)), Number(le(b, i + 5, 4))] : null;
  i += chunks ? 9 : 1;
  if ((chunks?.[0] ?? 1) !== (want.dca?.numberOfChunks ?? 1) || (chunks && chunks[1] !== want.dca.chunkIntervalBlocks)) throw bad("the channel splits the swap differently");
  // Boost fee (2 bytes), boost status and a flag must be all that is left
  return b.length - i === 4;
}

const sleep = (ms) => new Promise((ok) => setTimeout(ok, ms));
// true: checked and right. false: it couldn't be read from the chain, so nothing is known. Throws if it is wrong.
export async function channelOnChain(want, tries = 5, wait = 1200) {
  let failures = 0;
  const key = channelKey(want.src.chain, want.depositAddress);
  if (!key) return false;
  for (let i = 0; i < tries; i++) {
    if (i) await sleep(wait);
    let j = null;
    try {
      const r = await fetch(CONFIG.CF_RPC, { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ id: 1, jsonrpc: "2.0", method: "state_getStorage", params: [key] }) });
      if (r.ok) j = await r.json();
    } catch { /* counted below */ }
    // An empty record means "not there yet"; two failed reads mean the chain can't be reached
    if (!j || j.error) { if (++failures >= 2) return false; continue; }
    if (j.result) return checkRecord(j.result, want);
  }
  return false;
}
export const cfDecimals = (a) => ASSETS[`${a?.chain}.${String(a?.asset).toUpperCase()}`]?.[2] ?? null;
