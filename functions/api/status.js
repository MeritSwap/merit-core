// Cloudflare Pages Function: GET /api/status
// Emergency pause switch — no deploy needed, reaches all users within ~1 minute at most.
// Cloudflare → Storage & Databases → KV → (namespace bound as ERRLOG) → "pause" key:
//   all            → all swaps stop; open deposit screens show a "do not send" warning
//   near,relay     → only these sources stop (thorchain, near, relay, maya, chainflip)
//   (delete the key) → everything returns to normal
// Optional "pause_message" key: a short explanation shown to users.
// The PAUSE environment variable is also read as a fallback (that one only takes effect on a new deploy).
// Planned maintenance announced by a route: it is paused from `from` to `to` (UTC) and comes back by itself.
const PLANNED = [
  // Announced for 08:00 UTC, no end time given
  { source: 'near', from: '2026-12-23T07:50:00Z', to: '2026-12-23T10:00:00Z', message: 'NEAR Intents is under planned maintenance. Other routes work as usual.' },
]

export async function onRequestGet({ env }) {
  let pause = '', message = ''
  try {
    if (env.ERRLOG) [pause, message] = await Promise.all([env.ERRLOG.get('pause', { cacheTtl: 60 }), env.ERRLOG.get('pause_message', { cacheTtl: 60 })])
  } catch { /* if KV can't be read, check the variable */ }
  // Routes kept off in code (independent of KV). Empty: Chainflip came back on Dec 21, 2026 after its 2026-11-21 vault attack
  const BUILTIN = []
  const kv = String(pause || env.PAUSE || '').toLowerCase().split(',').map((s) => s.trim()).filter(Boolean)
  const now = Date.now()
  const planned = PLANNED.filter((p) => now >= Date.parse(p.from) && now < Date.parse(p.to))
  const raw = [...new Set([...BUILTIN, ...planned.map((p) => p.source), ...kv])]
  const all = raw.some((s) => ['all', 'true', '1', 'yes'].includes(s))
  const body = {
    paused: all,
    sources: all ? [] : raw.filter((s) => /^[a-z0-9]+$/.test(s)),
    message: String(message || env.PAUSE_MESSAGE || (all ? '' : planned[0]?.message) || '').slice(0, 200),
    // Routes off in code are disabled silently: the swap screen shows no "Paused" warning (it does if also paused via KV)
    quiet: BUILTIN.filter((s) => !kv.includes(s) && !planned.some((p) => p.source === s)),
  }
  return new Response(JSON.stringify(body), { headers: { 'content-type': 'application/json', 'cache-control': 'no-store' } })
}
