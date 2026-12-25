// Deposit address verification: the address shown to the user or sent to the wallet must be
// the ACTIVE vault address of that chain according to two independent sources.
// Even if one is compromised, a fake address never reaches the screen; if in doubt, the action is stopped (fail safe).
import { CONFIG } from "../config";

// Local development only (Vite sets import.meta.env.DEV). Undefined on the server and in production builds.
const DEV = () => !!(import.meta.env && import.meta.env.DEV);

const lc = (s) => String(s || "").trim().toLowerCase();

async function json(url) {
  const r = await fetch(url, { cache: "no-store" });
  if (!r.ok) throw new Error(`HTTP ${r.status}`);
  return r.json();
}
// Same, plus which operator answered: the host itself for a direct request, or the upstream host our proxy
// reports (x-upstream) for a request through /api/. Empty if unknown.
async function sourced(url) {
  const r = await fetch(url, { cache: "no-store" });
  if (!r.ok) throw new Error(`HTTP ${r.status}`);
  const host = url.startsWith("/") ? r.headers.get("x-upstream") || "" : new URL(url).host;
  return { data: await r.json(), host: host.toLowerCase() };
}

// Extracts the chain's active addresses and routers from the vault list
function fromVaults(vaults, chain) {
  const addrs = new Set(), routers = new Set();
  (Array.isArray(vaults) ? vaults : []).filter((v) => v.status === "ActiveVault").forEach((v) => {
    (v.addresses || []).filter((a) => a.chain === chain).forEach((a) => addrs.add(lc(a.address)));
    (v.routers || []).filter((r) => r.chain === chain).forEach((r) => routers.add(lc(r.router)));
  });
  return { addrs, routers };
}
function fromInbound(list, chain) {
  const e = (Array.isArray(list) ? list : []).find((x) => x.chain === chain);
  return { addrs: new Set(e ? [lc(e.address)] : []), routers: new Set(e?.router ? [lc(e.router)] : []) };
}

const FAIL = "Security check failed: we couldn't confirm this deposit address with two independent sources. Nothing was sent. Please try again in a minute.";

// THORChain: Liquify (directly from the browser) + a second THORNode run by a different operator (via our server).
// The two answers must come from two different hosts: if both fell back to the same node, that node would be
// confirming itself, so the check fails instead.
export async function verifyThorAddress({ chain, address, router }) {
  let a, b;
  try {
    [a, b] = await Promise.all([
      sourced("https://gateway.liquify.com/chain/thorchain_api/thorchain/vaults/asgard").catch(() => sourced(`${CONFIG.THORNODE}/thorchain/vaults/asgard`)),
      // In production always the second, independent node; in local development, if it's unreachable, fall back to the normal source
      sourced("/api/thornode2/thorchain/vaults/asgard").catch((e) => { if (DEV()) return sourced(`${CONFIG.THORNODE}/thorchain/vaults/asgard`); throw e; }),
    ]);
  } catch { throw new Error(FAIL); }
  if (!DEV() && (!a.host || !b.host || a.host === b.host)) throw new Error(FAIL);
  check(fromVaults(a.data, chain), fromVaults(b.data, chain), address, router);
}

// THORChain runs several active vaults at once and rotates which one it hands out, so an open deposit can name a
// different vault than the one offered now. true/false: whether both independent nodes list this address as an active
// vault. null: they couldn't both be asked.
export async function isActiveThorVault({ chain, address }) {
  try {
    const [a, b] = await Promise.all([
      sourced("https://gateway.liquify.com/chain/thorchain_api/thorchain/vaults/asgard").catch(() => sourced(`${CONFIG.THORNODE}/thorchain/vaults/asgard`)),
      sourced("/api/thornode2/thorchain/vaults/asgard"),
    ]);
    if (!a.host || !b.host || a.host === b.host) return null;
    const x = fromVaults(a.data, chain).addrs, y = fromVaults(b.data, chain).addrs, ad = lc(address);
    if (!x.size || !y.size) return null;
    return !!ad && x.has(ad) && y.has(ad);
  } catch { return null; }
}

// Maya: MAYANode vault list + Maya Midgard's inbound list (two separate services)
export async function verifyMayaAddress({ chain, address, router }) {
  let a, b;
  try {
    [a, b] = await Promise.all([
      json(`${CONFIG.MAYANODE}/vaults/asgard`),
      json(`${CONFIG.MAYA_MIDGARD}/mayachain/inbound_addresses`),
    ]);
  } catch { throw new Error(FAIL); }
  // Midgard only gives the single current address; the vault list gives all active ones. The address must be in both.
  check(fromVaults(a, chain), fromInbound(b, chain), address, router);
}

function check(x, y, address, router) {
  const ad = lc(address);
  if (!ad || !x.addrs.has(ad) || !y.addrs.has(ad)) throw new Error(FAIL);
  if (router) {
    const r = lc(router);
    if (!x.routers.has(r) || !y.routers.has(r)) throw new Error(FAIL);
  }
}
