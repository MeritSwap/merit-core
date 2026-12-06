// NEAR Intents 1Click key header. If the value from the partner dashboard is a JWT (eyJ... a.b.c), the legacy
// "Authorization: Bearer" method is used; otherwise the recommended "X-API-Key" header.
// This file runs only on the server (Vite proxy, Vercel function); the key never reaches the browser.
export function oneClickAuthHeaders(key) {
  const k = (key || '').trim()
  if (!k) return {}
  const isJwt = /^eyJ[\w-]*\.[\w-]+\.[\w-]+$/.test(k)
  return isJwt ? { Authorization: `Bearer ${k}` } : { 'X-API-Key': k }
}
