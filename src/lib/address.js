// Address validation per chain (in the browser, instant). Two layers:
//  1) format: the right prefix, alphabet and length for the chain;
//  2) checksum, where the address format has one: bech32/bech32m (BTC, LTC, Cosmos, THORChain, Cardano,
//     Zcash unified), base58check (BTC, LTC, BCH legacy, DOGE, DASH, ZEC transparent, TRON), XRP's base58check,
//     CashAddr (BCH) and EIP-55 for mixed-case EVM addresses. A typo in an address with a checksum is caught here,
//     before any funds move. Solana addresses must decode to 32 bytes. Monero is checked for format only.
// Chains without a rule are rejected: a new chain must get a rule before it can be used.
import { sha256 } from "@noble/hashes/sha256";
import { keccak_256 } from "@noble/hashes/sha3";

const B58 = "[1-9A-HJ-NP-Za-km-z]";
const BECH = "[02-9ac-hj-np-z]";
const EVM = /^0x[0-9a-fA-F]{40}$/;

// ---------- base58 / base58check ----------
const BTC_ALPHABET = "123456789ABCDEFGHJKLMNPQRSTUVWXYZabcdefghijkmnopqrstuvwxyz";
const XRP_ALPHABET = "rpshnaf39wBUDNEGHJKLM4PQRST7VWXYZ2bcdeCg65jkm8oFqi1tuvAxyz";
function b58decode(s, alphabet = BTC_ALPHABET) {
  let n = 0n;
  for (const c of s) {
    const i = alphabet.indexOf(c);
    if (i < 0) return null;
    n = n * 58n + BigInt(i);
  }
  const bytes = [];
  while (n > 0n) { bytes.unshift(Number(n % 256n)); n /= 256n; }
  for (const c of s) { if (c === alphabet[0]) bytes.unshift(0); else break; }
  return Uint8Array.from(bytes);
}
const eq = (a, b) => a.length === b.length && a.every((x, i) => x === b[i]);
// Returns the payload (version bytes + hash) if the 4-byte double-SHA-256 checksum is right, else null
function b58check(s, alphabet = BTC_ALPHABET) {
  const d = b58decode(s, alphabet);
  if (!d || d.length < 5) return null;
  const payload = d.slice(0, -4), sum = sha256(sha256(payload)).slice(0, 4);
  return eq(sum, d.slice(-4)) ? payload : null;
}
const hexVersion = (p, n) => Array.from(p.slice(0, n), (b) => b.toString(16).padStart(2, "0")).join("");
// versions: allowed version prefixes as hex; size: total payload length (version + 20-byte hash)
const base58Rule = (versions, size = 21, alphabet = BTC_ALPHABET) => (a) => {
  const p = b58check(a, alphabet);
  if (!p || p.length !== size) return false;
  return versions.includes(hexVersion(p, size - 20));
};

// ---------- bech32 / bech32m (BIP-173, BIP-350) ----------
const CHARSET = "qpzry9x8gf2tvdw0s3jn54khce6mua7l";
const BECH32 = 1, BECH32M = 0x2bc830a3;
function polymod(values) {
  const G = [0x3b6a57b2, 0x26508e6d, 0x1ea119fa, 0x3d4233dd, 0x2a1462b3];
  let chk = 1;
  for (const v of values) {
    const b = chk >>> 25;
    chk = ((chk & 0x1ffffff) << 5) ^ v;
    for (let i = 0; i < 5; i++) if ((b >>> i) & 1) chk ^= G[i];
  }
  return chk >>> 0;
}
const hrpExpand = (hrp) => [...[...hrp].map((c) => c.charCodeAt(0) >> 5), 0, ...[...hrp].map((c) => c.charCodeAt(0) & 31)];
// Returns { hrp, data, spec } or null. maxLen: 90 for segwit; no limit for Cardano and Zcash unified addresses.
function bech32decode(s, maxLen = 90) {
  if (s.length > maxLen || (s !== s.toLowerCase() && s !== s.toUpperCase())) return null;
  s = s.toLowerCase();
  const pos = s.lastIndexOf("1");
  if (pos < 1 || pos + 7 > s.length) return null;
  const hrp = s.slice(0, pos), data = [];
  for (const c of s.slice(pos + 1)) { const v = CHARSET.indexOf(c); if (v < 0) return null; data.push(v); }
  const pm = polymod([...hrpExpand(hrp), ...data]);
  const spec = pm === BECH32 ? "bech32" : pm === BECH32M ? "bech32m" : null;
  return spec ? { hrp, data: data.slice(0, -6), spec } : null;
}
function from5bits(data) {
  let acc = 0, bits = 0; const out = [];
  for (const v of data) { acc = ((acc << 5) | v) & 0xfff; bits += 5; while (bits >= 8) { bits -= 8; out.push((acc >> bits) & 255); } }
  if (bits >= 5 || ((acc << (8 - bits)) & 255)) return null;
  return out;
}
// Segwit address (BTC, LTC): v0 must be bech32 with a 20/32-byte program, v1+ must be bech32m
const segwitRule = (hrp) => (a) => {
  const d = bech32decode(a);
  if (!d || d.hrp !== hrp || !d.data.length) return false;
  const ver = d.data[0], prog = from5bits(d.data.slice(1));
  if (!prog || ver > 16 || prog.length < 2 || prog.length > 40) return false;
  if (ver === 0) return d.spec === "bech32" && (prog.length === 20 || prog.length === 32);
  return d.spec === "bech32m";
};
const bech32Rule = (hrp, spec, maxLen = 90) => (a) => {
  const d = bech32decode(a, maxLen);
  return !!d && d.hrp === hrp && d.spec === spec;
};

// ---------- CashAddr (BCH) ----------
function cashaddrOk(a) {
  if (a !== a.toLowerCase() && a !== a.toUpperCase()) return false;
  const low = a.toLowerCase();
  const s = low.startsWith("bitcoincash:") ? low : "bitcoincash:" + low;
  const [prefix, payload] = s.split(":");
  const values = [...[...prefix].map((c) => c.charCodeAt(0) & 31), 0];
  for (const c of payload) { const v = CHARSET.indexOf(c); if (v < 0) return false; values.push(v); }
  const G = [0x98f2bc8e61n, 0x79b76d99e2n, 0xf33e5fb3c4n, 0xae2eabe2a8n, 0x1e4f43e470n];
  let c = 1n;
  for (const d of values) {
    const c0 = c >> 35n;
    c = ((c & 0x07ffffffffn) << 5n) ^ BigInt(d);
    for (let i = 0; i < 5; i++) if ((c0 >> BigInt(i)) & 1n) c ^= G[i];
  }
  return (c ^ 1n) === 0n;
}

// ---------- EIP-55 ----------
function evmOk(a) {
  if (!EVM.test(a)) return false;
  const hex = a.slice(2);
  if (hex === hex.toLowerCase() || hex === hex.toUpperCase()) return true; // no checksum to verify
  const hash = keccak_256(new TextEncoder().encode(hex.toLowerCase()));
  for (let i = 0; i < 40; i++) {
    const nibble = (hash[i >> 1] >> (i % 2 ? 0 : 4)) & 15;
    const c = hex[i];
    if (/[a-f]/i.test(c) && (nibble >= 8 ? c !== c.toUpperCase() : c !== c.toLowerCase())) return false;
  }
  return true;
}

// ---------- rules ----------
const test = (f, a) => (f instanceof RegExp ? f.test(a) : f(a));
const all = (...fs) => (a) => fs.every((f) => test(f, a));
const any = (...fs) => (a) => fs.some((f) => test(f, a));

const RULES = {
  ETH: evmOk, BSC: evmOk, AVAX: evmOk, BASE: evmOk, ARB: evmOk, HOOD: evmOk, HYPE: evmOk,
  // Small token networks (all EVM)
  POL: evmOk, OP: evmOk, MON: evmOk, UNI: evmOk, MEGA: evmOk, SONIC: evmOk, BERA: evmOk, LINEA: evmOk,
  ZKS: evmOk, SCR: evmOk, MNT: evmOk, CELO: evmOk, CRO: evmOk, WLD: evmOk, ABS: evmOk, INK: evmOk,
  KAT: evmOk, SONE: evmOk, XPL: evmOk, ARC: evmOk, ELYS: evmOk, FLOW: evmOk,
  BTC: any(segwitRule("bc"), all(new RegExp(`^[13]${B58}{25,34}$`), base58Rule(["00", "05"]))),
  LTC: any(segwitRule("ltc"), all(new RegExp(`^[LM3]${B58}{26,33}$`), base58Rule(["30", "32", "05"]))),
  BCH: any(all(new RegExp(`^(bitcoincash:)?[qp]${BECH}{41}$`, "i"), cashaddrOk), all(new RegExp(`^[13]${B58}{25,34}$`), base58Rule(["00", "05"]))),
  DOGE: all(new RegExp(`^[DA9]${B58}{25,34}$`), base58Rule(["1e", "16"])),
  DASH: all(new RegExp(`^[X7]${B58}{33}$`), base58Rule(["4c", "10"])),
  ZEC: any(all(new RegExp(`^(t1|t3)${B58}{33}$`), base58Rule(["1cb8", "1cbd"], 22)), all(new RegExp(`^u1${BECH}{50,}$`), bech32Rule("u", "bech32m", Infinity))),
  SOL: (a) => new RegExp(`^${B58}{32,44}$`).test(a) && b58decode(a)?.length === 32,
  TRON: all(new RegExp(`^T${B58}{33}$`), base58Rule(["41"])),
  XRP: all(/^r[1-9A-HJ-NP-Za-km-z]{24,34}$/, base58Rule(["00"], 21, XRP_ALPHABET)),
  GAIA: all(new RegExp(`^cosmos1${BECH}{38,58}$`), bech32Rule("cosmos", "bech32")),
  THOR: all(new RegExp(`^thor1${BECH}{38,58}$`), bech32Rule("thor", "bech32")),
  ADA: all(new RegExp(`^addr1${BECH}{50,}$`), bech32Rule("addr", "bech32", Infinity)),
  XMR: new RegExp(`^[48]${B58}{94}(${B58}{11})?$`), // standard (95) or integrated (106) address; format only
};

export function isValidAddress(chain, address) {
  const a = (address || "").trim();
  if (!a) return false;
  const rule = RULES[chain];
  if (!rule) return false; // unknown chain: rejected, not waved through
  try { return !!test(rule, a); } catch { return false; }
}

// Are two addresses the same recipient? Exact match, except for formats that are case-insensitive by design:
// EVM hex (0x...), bech32/bech32m (bc1, ltc1, thor1, cosmos1, u1...) and CashAddr. A base58 address
// (Solana, Tron, XRP, BTC legacy...) differs if the case differs, so those are compared exactly.
const noBch = (s) => String(s || "").trim().replace(/^bitcoincash:/i, "");
const caseless = (s) => EVM.test(s) || !!bech32decode(s, Infinity) || (/^[qp]/i.test(s) && cashaddrOk(s));
export function sameAddr(a, b) {
  const x = noBch(a), y = noBch(b);
  if (!x || !y) return false;
  if (x === y) return true;
  return x.toLowerCase() === y.toLowerCase() && caseless(x) && caseless(y);
}

export const base58Bytes = (s) => b58decode(s);

// An address as the raw bytes a chain stores: EVM and Tron 20 bytes, Solana 32, Bitcoin { type, hash }. null if the
// address isn't valid for the chain or its form isn't covered. Used to compare with on-chain records byte by byte.
export function addressBytes(chain, address) {
  const a = String(address || "").trim();
  if (!isValidAddress(chain, a)) return null;
  if (EVM.test(a)) return Uint8Array.from(a.slice(2).match(/../g), (h) => parseInt(h, 16));
  if (chain === "TRON") return b58check(a).slice(1);
  if (chain === "SOL") return b58decode(a);
  if (chain !== "BTC") return null;
  const d = bech32decode(a);
  if (!d) { const p = b58check(a); return p ? { type: p[0] === 5 ? "p2sh" : "p2pkh", hash: p.slice(1) } : null; }
  const hash = Uint8Array.from(from5bits(d.data.slice(1))), ver = d.data[0];
  const type = ver === 0 ? (hash.length === 20 ? "p2wpkh" : "p2wsh") : ver === 1 && hash.length === 32 ? "taproot" : null;
  return type ? { type, hash } : null;
}
