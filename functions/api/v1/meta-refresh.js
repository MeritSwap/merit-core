// POST /api/v1/meta-refresh — rebuilds the route metadata snapshot (functions/_shared/meta.js) in its own invocation,
// so the requests it takes don't count against a user's request. Only Merit's own servers can call it: the
// request must carry a token signed with the server secret, valid for one minute.
import { validRefreshToken, rebuild } from '../../_shared/meta.js'
import { useServerFetch } from '../../_shared/internal.js'

const reply = (status, body) => new Response(JSON.stringify(body), { status, headers: { 'content-type': 'application/json', 'cache-control': 'no-store' } })

export async function onRequestPost({ request, env }) {
  if (!env.ERRLOG || !(await validRefreshToken(env, request.headers.get('x-merit-refresh')))) return reply(404, { message: 'Not found' })
  useServerFetch(env)
  try {
    const snap = await rebuild(env)
    return reply(200, { ok: true, failed: snap.failed })
  } catch {
    return reply(502, { ok: false })
  }
}
