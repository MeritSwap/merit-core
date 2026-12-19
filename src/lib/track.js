// Swap tracking link: the deposit details travel in the # part of the URL.
// Nothing after # is sent to the server (so it never reaches logs); the swap can be followed again from the link.
const pickAsset = (a) => a && { id: a.id, symbol: a.symbol, chain: a.chain, ...(a.address ? { address: a.address } : {}) };
// A record's asset with its chain and symbol always filled in. Records written by meritswap.com carry both, but a
// record posted by hand may hold only the id ("BTC.BTC"); the page must still render it instead of crashing.
export function fullAsset(a) {
  if (!a || typeof a !== "object" || typeof a.id !== "string") return a;
  const [chain = "", rest = ""] = a.id.split(".");
  const sym = rest.split("-")[0];
  const str = (v) => typeof v === "string" && v ? v : "";
  return { ...a, chain: str(a.chain) || chain || "?", symbol: str(a.symbol) || sym || a.id };
}

export function encodeTrack(ch) {
  const o = {
    v: 1, s: ch.source || "thorchain", i: ch.id, a: ch.address, m: ch.memo || undefined, n: ch.amount,
    f: pickAsset(ch.from), t: pickAsset(ch.to), d: ch.dest, r: ch.refundAddr || undefined,
    o: ch.expectedOut, c: ch.createdAt, e: ch.expiresAt,
    // USD value when the swap was opened (a fallback for volume stats; the route's own USD value is preferred)
    u: ch.inUsd || (ch.from?.priceUSD ? Math.round(Number(ch.amount) * ch.from.priceUSD * 100) / 100 : undefined) || undefined,
    // Limit order: kind + target price + order expiry
    k: ch.kind === "limit" ? "limit" : ch.kind === "token" ? "token" : undefined,
    l: ch.kind === "limit" && ch.limit ? { p: ch.limit.price, x: ch.limit.orderExpiresAt } : undefined,
    // Swap sent from a wallet: there is no deposit address, so the "a" field holds the transaction id
    w: ch.wallet ? 1 : undefined, h: ch.wallet ? ch.hash || undefined : undefined,
    // THORChain wallet-free reference: lets a link opened elsewhere be checked against THORChain (linkcheck.js)
    g: ch.reference || undefined,
    // Open tag from MeritSwap's server (BOB Gateway orders): proves the order was opened through MeritSwap
    x: ch.openTag || undefined,
    // Seal from MeritSwap's server (Relay, BOB Gateway): binds the deposit address to its recipient (linkcheck.js)
    z: ch.seal || undefined,
  };
  const bytes = new TextEncoder().encode(JSON.stringify(o));
  let bin = ""; bytes.forEach((b) => { bin += String.fromCharCode(b); });
  return btoa(bin).replace(/\+/g, "-").replace(/\//g, "_").replace(/=+$/, "");
}

export function decodeTrack(str) {
  try {
    const b64 = str.replace(/-/g, "+").replace(/_/g, "/");
    const bin = atob(b64 + "===".slice((b64.length + 3) % 4));
    const o = JSON.parse(new TextDecoder().decode(Uint8Array.from(bin, (c) => c.charCodeAt(0))));
    if (o.v !== 1 || !o.a || !o.f || !o.t || !o.d) return null;
    return {
      source: o.s, id: o.i, address: o.a, memo: o.m || "", amount: o.n, from: fullAsset(o.f), to: fullAsset(o.t), dest: o.d,
      refundAddr: o.r || "", inUsd: Number(o.u) || 0, expectedOut: Number(o.o) || 0, createdAt: Number(o.c) || Date.now(), expiresAt: Number(o.e) || 0,
      fromLink: true,
      ...(o.g ? { reference: String(o.g) } : {}),
      ...(typeof o.x === "string" ? { openTag: o.x } : {}),
      ...(typeof o.z === "string" ? { seal: o.z } : {}),
      ...(o.w ? { wallet: true, hash: o.h || "" } : {}),
      ...(o.k === "limit" ? { kind: "limit", limit: { price: Number(o.l?.p) || 0, orderExpiresAt: Number(o.l?.x) || 0 } } : {}),
    };
  } catch { return null; }
}

export const trackUrl = (ch) => `${location.origin}/tx#${encodeTrack(ch)}`;

// Short link: the swap details are stored on the server (Cloudflare KV) -> meritswap.com/tx/<24 characters> (older links: 16)
export const SHORT_RE = /^\/tx\/([0-9A-Za-z]{24}|[0-9A-Za-z]{16})$/;
// If ch.snap is set (the route prices seen when the swap was confirmed), the server also creates a receipt: { id, proof }
export async function registerShort(ch) {
  const r = await fetch("/api/t", { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ track: encodeTrack(ch), ...(ch.snap ? { snap: ch.snap } : {}) }) });
  if (!r.ok) throw new Error("short link unavailable");
  const j = await r.json();
  const id = /^(?:[0-9A-Za-z]{16}|[0-9A-Za-z]{24})$/.test(j.id || "") ? j.id : null;
  return id && { id, proof: /^r[0-9a-f]{24}$/.test(j.proof || "") ? j.proof : undefined };
}
export async function loadShort(id) {
  const r = await fetch(`/api/t/${id}`);
  if (!r.ok) return null;
  const j = await r.json();
  const ch = decodeTrack(j.track || "");
  return ch && { ...ch, shortId: id, ...(/^r[0-9a-f]{24}$/.test(j.proof || "") ? { proofId: j.proof } : {}), ...(Number(j.done) > 0 ? { verifiedDone: { at: Number(j.done), usd: Number(j.usd) || 0, txIn: j.tx?.in || "", txOut: j.tx?.out || "" } } : {}) };
}
// Swap finished: the server checks it with the route and adds it to the volume once
export const reportDone = (id) => fetch(`/api/t/${id}`, { method: "POST" }).catch(() => {});
// Swap seen as finished in the "Recent swaps" list (tracking page may have been closed): find its short id from the
// stored tracking data (same swap → same id, nothing new is written) and report it so it is counted once
export async function reportDoneByTrack(track) {
  try {
    const r = await fetch("/api/t", { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ track }) });
    const j = r.ok ? await r.json() : null;
    if (/^(?:[0-9A-Za-z]{16}|[0-9A-Za-z]{24})$/.test(j?.id || "")) await reportDone(j.id);
  } catch { /* the server sweep counts it later */ }
}
