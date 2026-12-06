// Vercel serverless function: /api/relay/* -> https://api.relay.link/*
// The Relay key is set in Vercel under Project Settings -> Environment Variables -> RELAY_API_KEY.
// Only the endpoints a swap needs are allowed, so the proxy can't be used for anything else.
const ALLOWED = [/^chains$/, /^currencies\/v2$/, /^quote\/v2$/, /^requests\/v3$/, /^intents\/status\/v3$/]

export default async function handler(req, res) {
  const path = [].concat(req.query.path || []).join('/')
  if (!ALLOWED.some((r) => r.test(path))) return res.status(404).json({ message: 'Not found' })
  if (!['GET', 'POST'].includes(req.method)) return res.status(405).json({ message: 'Method not allowed' })

  const qs = new URLSearchParams()
  for (const [k, v] of Object.entries(req.query)) if (k !== 'path') [].concat(v).forEach((x) => qs.append(k, x))
  const key = (process.env.RELAY_API_KEY || '').trim()
  const r = await fetch(`https://api.relay.link/${path}${qs.toString() ? `?${qs}` : ''}`, {
    method: req.method,
    headers: { 'content-type': 'application/json', accept: 'application/json', ...(key ? { 'x-api-key': key } : {}) },
    body: req.method === 'POST' ? JSON.stringify(req.body ?? {}) : undefined,
  })
  const text = await r.text()
  res.status(r.status).setHeader('content-type', r.headers.get('content-type') || 'application/json').send(text)
}
