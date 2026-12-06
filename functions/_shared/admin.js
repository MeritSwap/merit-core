// Admin pages (/api/swaps, /api/stats, /api/errors): key check in constant time + a limit on wrong guesses.
// A wrong key always gets the same 404 as a missing page, so the admin pages can't be discovered by probing.
const FAILS = new Map() // ip → { n, until }
const MAX_FAILS = 10, WINDOW_MS = 10 * 60_000

const digest = async (s) => new Uint8Array(await crypto.subtle.digest('SHA-256', new TextEncoder().encode(String(s))))

// Compares fixed-length digests byte by byte without stopping early, so the response time says nothing about the key
async function sameKey(given, expected) {
  const [a, b] = await Promise.all([digest(given), digest(expected)])
  let diff = 0
  for (let i = 0; i < a.length; i++) diff |= a[i] ^ b[i]
  return diff === 0
}

const notFound = () => new Response('Not found', { status: 404, headers: { 'cache-control': 'no-store' } })

// Returns null if the request carries the right ADMIN_KEY, otherwise the Response to send back
export async function requireAdmin(request, env) {
  const ip = request.headers.get('cf-connecting-ip') || 'unknown'
  const now = Date.now()
  const f = FAILS.get(ip)
  if (f && f.until > now && f.n >= MAX_FAILS) return new Response('Too many attempts. Try again later.', { status: 429, headers: { 'cache-control': 'no-store', 'retry-after': '600' } })
  const key = new URL(request.url).searchParams.get('key') || ''
  if (env.ADMIN_KEY && key && (await sameKey(key, env.ADMIN_KEY))) return null
  const cur = f && f.until > now ? f : { n: 0, until: now + WINDOW_MS }
  cur.n++
  FAILS.set(ip, cur)
  if (FAILS.size > 5000) for (const [k, v] of FAILS) if (v.until <= now) FAILS.delete(k)
  return notFound()
}
