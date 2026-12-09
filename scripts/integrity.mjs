// Shared helpers for checking the live site against a release (used by release-manifest.mjs, watch-live.mjs and verify-site.mjs).
import { createHash } from "node:crypto";

// A path that doesn't exist: used to check that the live site really answers 404.html with a 404
export const NOT_FOUND_PROBE = "/__merit-not-found-check";

export const sha256 = (buf) => createHash("sha256").update(buf).digest("hex");

// Pieces Cloudflare adds on its own, not ours but trusted:
// the Pages Analytics beacon and the email obfuscation script (both from Cloudflare's own domain / /cdn-cgi).
const CF_BEACON = /^https:\/\/static\.cloudflareinsights\.com\/beacon\.min\.js$/;
const CF_EMAIL = /^\/cdn-cgi\/scripts\/[0-9a-f]+\/cloudflare-static\/email-decode\.min\.js$/;

// Security signature of an HTML page: everything that can run (script srcs, inline script contents,
// modulepreload / stylesheet / preload links), in order. Text changes don't affect it; adding or changing a script does.
// Cloudflare's own beacon and email scripts are left out.
const DATA_TYPES = new Set(["application/json", "application/ld+json"]);

export function htmlSignature(html) {
  const out = [];
  const tagRe = /<script\b([^>]*)>([\s\S]*?)<\/script>|<link\b([^>]*)>/gi;
  let m;
  while ((m = tagRe.exec(html))) {
    if (m[1] !== undefined) {
      const attrs = m[1];
      const src = (/\bsrc\s*=\s*["']([^"']+)["']/i.exec(attrs) || [])[1];
      if (src) {
        if (CF_BEACON.test(src) || CF_EMAIL.test(src)) continue;
        out.push(`script:${src}`);
      } else {
        const type = ((/\btype\s*=\s*["']([^"']+)["']/i.exec(attrs) || [])[1] || "").toLowerCase();
        // Data blocks can't run: browsers never execute a script whose type is exactly application/json or
        // application/ld+json. Pair pages get one added on every request (the live price), so data blocks are left
        // out. Anything else with "json" in its type is NOT treated as data and its content is compared like code.
        if (DATA_TYPES.has(type.trim())) continue;
        out.push(`inline:${type}:${sha256(m[2].replace(/\r\n/g, "\n").trim())}`);
      }
    } else {
      const attrs = m[3];
      const rel = ((/\brel\s*=\s*["']([^"']+)["']/i.exec(attrs) || [])[1] || "").toLowerCase();
      if (!/modulepreload|stylesheet|preload|manifest|icon/.test(rel)) continue;
      const href = (/\bhref\s*=\s*["']([^"']+)["']/i.exec(attrs) || [])[1] || "";
      out.push(`link:${rel}:${href}`);
    }
  }
  // Inline event handlers (onerror= and the like) are part of the signature too
  const handlers = html.match(/\son[a-z]+\s*=\s*["'][^"']*["']/gi) || [];
  for (const h of handlers) out.push(`handler:${sha256(h.trim())}`);
  // Tags that can send visitors elsewhere or change where the page loads from, even without a script:
  // <meta http-equiv> (refresh redirects, CSP), <base>, frames/embeds and form targets.
  const norm = (t) => t.replace(/\s+/g, " ").trim();
  const navRe = /<meta\b[^>]*\bhttp-equiv\s*=[^>]*>|<base\b[^>]*>|<(?:iframe|frame|object|embed)\b[^>]*>|<form\b[^>]*>/gi;
  for (const t of html.match(navRe) || []) out.push(`nav:${sha256(norm(t))}`);
  return out;
}

// The Content-Security-Policy value of a path in the _headers file
export function cspFromHeaders(text, path) {
  const lines = text.split(/\r?\n/);
  let cur = null, found = null;
  for (const l of lines) {
    if (!l.trim() || l.trim().startsWith("#")) continue;
    if (!/^\s/.test(l)) { cur = l.trim(); continue; }
    const m = /^\s+Content-Security-Policy:\s*(.+)$/.exec(l);
    if (m && cur === path) found = m[1].trim();
  }
  return found;
}
export const normCsp = (v) => String(v || "").replace(/\s+/g, " ").trim();
