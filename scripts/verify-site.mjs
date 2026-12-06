// Checks that what https://meritswap.com serves right now is a release signed by Merit's key.
//
//   node scripts/verify-site.mjs                 (or: npm run verify-site)
//   node scripts/verify-site.mjs --site=https://meritswap.com --key=<base64 public key>
//
// 1. Downloads /.well-known/merit-release.json and its Ed25519 signature (.sig) and checks the signature
//    against the public key in release-public-key.txt (published in this repository, not on the site).
// 2. Compares the live site with that signed release: every code file byte for byte (SHA-256), every page's
//    scripts and preloads, and the Content-Security-Policy header.
//
// Someone who took over the site or the Cloudflare account could change the files, but not sign them:
// this script then fails. It can't see an attack that serves different content only to some visitors.
// No dependencies: Node.js 20 or newer.
import { createPublicKey, verify } from "node:crypto";
import { readFileSync, existsSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { sha256, htmlSignature, normCsp, NOT_FOUND_PROBE } from "./integrity.mjs";

const arg = (name) => (process.argv.find((a) => a.startsWith(`--${name}=`)) || "").slice(name.length + 3);
const keyFile = fileURLToPath(new URL("../release-public-key.txt", import.meta.url));
const KEY = arg("key") || (existsSync(keyFile) ? readFileSync(keyFile, "utf8").trim() : "");
const SITE = (arg("site") || "https://meritswap.com").replace(/\/+$/, "");

// Ed25519 public key from its raw 32 bytes (SPKI DER = fixed 12-byte prefix + key)
function publicKey(b64) {
  const raw = Buffer.from(b64, "base64");
  if (raw.length !== 32) throw new Error("the public key must be 32 bytes, base64");
  return createPublicKey({ key: Buffer.concat([Buffer.from("302a300506032b6570032100", "hex"), raw]), format: "der", type: "spki" });
}

async function get(url, binary = false) {
  const r = await fetch(url, { headers: { "cache-control": "no-cache", "user-agent": "merit-verify-site" }, redirect: "manual", signal: AbortSignal.timeout(20000) });
  const body = binary ? Buffer.from(await r.arrayBuffer()) : await r.text();
  return { status: r.status, headers: r.headers, body };
}

async function pool(items, n, fn) {
  let i = 0;
  await Promise.all(Array.from({ length: n }, async () => { while (i < items.length) await fn(items[i++]); }));
}

async function main() {
  if (!KEY) throw new Error("no public key: release-public-key.txt is missing and --key wasn't given");
  // 1) Signature
  const [m, s] = await Promise.all([get(`${SITE}/.well-known/merit-release.json`, true), get(`${SITE}/.well-known/merit-release.sig`)]);
  if (m.status !== 200 || s.status !== 200) throw new Error(`release files not found (HTTP ${m.status} / ${s.status})`);
  if (!verify(null, m.body, publicKey(KEY), Buffer.from(s.body.trim(), "base64"))) throw new Error("SIGNATURE INVALID: the release file was not signed by Merit's key");
  const rel = JSON.parse(m.body.toString("utf8"));
  console.log(`Signature OK: release from ${rel.createdAt}`);

  // 2) Live site vs signed release
  const problems = [];
  for (const [path, want] of Object.entries(rel.csp || {})) {
    if (!want) continue;
    const r = await get(SITE + path);
    if (normCsp(r.headers.get("content-security-policy")) !== normCsp(want)) problems.push(`${path}: Content-Security-Policy differs`);
  }
  await pool(Object.entries(rel.pages || {}), 6, async ([path, want]) => {
    const r = await get(SITE + path).catch((e) => ({ error: e.message }));
    if (r.error) return problems.push(`${path}: could not load (${r.error})`);
    const okStatus = path === NOT_FOUND_PROBE ? 404 : 200;
    if (r.status !== okStatus) return problems.push(`${path}: HTTP ${r.status}`);
    if (JSON.stringify(htmlSignature(r.body)) !== JSON.stringify(want)) problems.push(`${path}: scripts differ from the signed release`);
  });
  await pool(Object.entries(rel.assets || {}), 8, async ([path, want]) => {
    const r = await get(SITE + path, true).catch((e) => ({ error: e.message }));
    if (r.error) return problems.push(`${path}: could not load (${r.error})`);
    if (r.status !== 200) return problems.push(`${path}: HTTP ${r.status}`);
    if (sha256(r.body) !== want) problems.push(`${path}: content differs from the signed release`);
  });

  const n = Object.keys(rel.pages || {}).length + Object.keys(rel.assets || {}).length;
  if (problems.length) {
    console.log(`FAILED: ${problems.length} of ${n} checks differ:\n- ${problems.slice(0, 30).join("\n- ")}`);
    process.exitCode = 1;
  } else console.log(`OK: all ${n} pages and code files match the signed release.`);
}

main().catch((e) => { console.error(`FAILED: ${e.message}`); process.exitCode = 1; });
