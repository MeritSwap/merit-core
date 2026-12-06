import { oneClickAuthHeaders } from '../_oneclick-auth.js'

// Vercel serverless function: /api/1click/* -> https://1click.chaindefuser.com/*
// The key is set in Vercel under Project Settings -> Environment Variables -> NEAR_INTENTS_JWT.
// Only the endpoints a swap needs are allowed, so the proxy can't be used for anything else.
const ALLOWED = [/^v0\/tokens$/, /^v0\/quote$/, /^v0\/status$/, /^v0\/deposit\/submit$/]

export default async function handler(req, res) {
  const parts = [].concat(req.query.path || [])
  const path = parts.join('/')
  if (!ALLOWED.some((r) => r.test(path))) return res.status(404).json({ message: 'Not found' })
  if (!['GET', 'POST'].includes(req.method)) return res.status(405).json({ message: 'Method not allowed' })

  const qs = new URLSearchParams()
  for (const [k, v] of Object.entries(req.query)) if (k !== 'path') [].concat(v).forEach((x) => qs.append(k, x))
  const url = `https://1click.chaindefuser.com/${path}${qs.toString() ? `?${qs}` : ''}`

  const r = await fetch(url, {
    method: req.method,
    headers: { 'content-type': 'application/json', accept: 'application/json', ...oneClickAuthHeaders(process.env.NEAR_INTENTS_JWT) },
    body: req.method === 'POST' ? JSON.stringify(req.body ?? {}) : undefined,
  })
  const text = await r.text()
  res.status(r.status).setHeader('content-type', r.headers.get('content-type') || 'application/json').send(text)
}
