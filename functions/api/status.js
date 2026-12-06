// Cloudflare Pages Function: GET /api/status
// Emergency pause switch — no deploy needed, reaches all users within ~1 minute at most.
// Cloudflare → Storage & Databases → KV → (namespace bound as ERRLOG) → "pause" key:
//   all            → all swaps stop; open deposit screens show a "do not send" warning
//   near,relay     → only these sources stop (thorchain, near, relay, maya, chainflip)
//   (delete the key) → everything returns to normal
// Optional "pause_message" key: a short explanation shown to users.
// The PAUSE environment variable is also read as a fallback (that one only takes effect on a new deploy).
export async function onRequestGet({ env }) {
  let pause = '', message = ''
  try {
    if (env.ERRLOG) [pause, message] = await Promise.all([env.ERRLOG.get('pause', { cacheTtl: 60 }), env.ERRLOG.get('pause_message', { cacheTtl: 60 })])
  } catch { /* if KV can't be read, check the variable */ }
  // Routes kept off in code (independent of KV): Chainflip after the 2026-11-21 vault attack, until the incident report is complete
  const BUILTIN = ['chainflip']
  const kv = String(pause || env.PAUSE || '').toLowerCase().split(',').map((s) => s.trim()).filter(Boolean)
  const raw = [...new Set([...BUILTIN, ...kv])]
  const all = raw.some((s) => ['all', 'true', '1', 'yes'].includes(s))
  const body = {
    paused: all,
    sources: all ? [] : raw.filter((s) => /^[a-z0-9]+$/.test(s)),
    message: String(message || env.PAUSE_MESSAGE || '').slice(0, 200),
    // Routes off in code are disabled silently: the swap screen shows no "Paused" warning (it does if also paused via KV)
    quiet: BUILTIN.filter((s) => !kv.includes(s)),
  }
  return new Response(JSON.stringify(body), { headers: { 'content-type': 'application/json', 'cache-control': 'no-store' } })
}
