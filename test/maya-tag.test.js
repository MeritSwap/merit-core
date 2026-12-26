// Maya swaps count as MeritSwap volume only when their memo names MeritSwap's MAYAName, and records counted before that
// rule are taken back out. The untagged swap below is a real one made in another app (affiliate "v0").
import { describe, it, expect, afterEach, vi } from 'vitest'
import { verifyDone, voidDone, wronglyCounted, addStats, addPublic, markDone, sweepPending } from '../functions/_shared/short.js'

const realFetch = globalThis.fetch
afterEach(() => { globalThis.fetch = realFetch; vi.resetModules() })
const json = (b, status = 200) => new Response(JSON.stringify(b), { status, headers: { 'content-type': 'application/json' } })
const TO = 'maya12ekyxdflyrdl8wy2cp3sjj4czcyvytv27wmrny', now = Date.now()
const track = (o) => btoa(JSON.stringify({ v: 1, s: 'maya', a: 'X'.repeat(20), w: 1, n: '60', d: TO, c: now - 1000, f: { id: 'MAYA.CACAO', symbol: 'CACAO', chain: 'MAYA' }, t: { id: 'MAYA.MAYA', symbol: 'MAYA', chain: 'MAYA' }, ...o })).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '')
const act = (aff) => ({ actions: [{ status: 'success', date: String(now * 1e6), height: '1', metadata: { swap: { memo: `=:MAYA.MAYA:${TO}:18845/3/0${aff}`, inPriceUSD: '0.0776' } }, in: [{ txID: 'A'.repeat(64), coins: [{ asset: 'MAYA.CACAO', amount: '600000000000' }] }], out: [] }] })
const rec = (o = {}) => ({ s: 'maya', n: '60', d: TO, c: now - 1000, f: { id: 'MAYA.CACAO' }, t: { id: 'MAYA.MAYA' }, ...o })
const run = async (aff, o) => { globalThis.fetch = async () => json(act(aff)); return verifyDone(rec(o), {}, now - 1000) }
function kv() {
  const m = new Map(), meta = new Map()
  return { m, meta, get: async (k, t) => (m.has(k) ? (t === 'json' ? JSON.parse(m.get(k)) : m.get(k)) : null), put: async (k, v, o) => { m.set(k, v); meta.set(k, o?.metadata) } }
}

describe('Maya volume', () => {
  it('counts a swap only with MeritSwap\'s own tag', async () => {
    expect(await run(':v0:50')).toBe(null)
    expect(await run('')).toBe(null)
    expect(await run(':merit:0')).toMatchObject({ ok: true, rf: 1 })
  })
  it('reads CACAO in its own 1e10 units, so its value is not 100 times too high', async () => {
    expect((await run(':merit:0')).usd).toBeCloseTo(4.656, 3)
    expect(await run(':merit:0', { n: '6000' })).toBe(null)
  })
  it('takes a wrongly counted record back out once, and leaves the rest', async () => {
    const s = kv(), env = { ERRLOG: s }, o = JSON.parse(atob(track().replace(/-/g, '+').replace(/_/g, '/')))
    await addStats(s, { s: 'near', f: { symbol: 'BTC' }, t: { symbol: 'ZEC' } }, 100)
    await addPublic(s, { s: 'near', f: { symbol: 'BTC' }, t: { symbol: 'ZEC' } }, 100, now - 5000, now - 9000, null)
    await markDone(s, 't:bad', { track: track(), created: now - 1000 }, o, 466.09, 'maya:A')
    expect(JSON.parse(s.m.get('stats:total')).count).toBe(2); expect(JSON.parse(s.m.get('stats:total')).usd).toBeCloseTo(566.09)
    expect(wronglyCounted(s.meta.get('t:bad'))).toBe(true)
    expect(await voidDone(s, 't:bad')).toBe(true)
    expect(await voidDone(s, 't:bad')).toBe(false)
    const day = new Date().toISOString().slice(0, 10)
    for (const k of ['stats:total', `stats:d:${day}`]) {
      const t = JSON.parse(s.m.get(k)); expect(t.count).toBe(1); expect(t.usd).toBeCloseTo(100); expect(t.src).toEqual({ near: { count: 1, usd: 100 } }); expect(t.pairs).toEqual({ 'BTC>ZEC': 1 })
    }
    expect(JSON.parse(s.m.get('pub:recent')).map((x) => x.s)).toEqual(['near'])
    expect(s.meta.get('t:bad').done).toBe(undefined)
    globalThis.fetch = async () => json(act(':merit:0'))
    expect(await sweepPending(env, { force: true, keys: [{ name: 't:bad', metadata: s.meta.get('t:bad') }] })).toEqual([])
    expect(wronglyCounted({ s: 'maya', done: 1, rf: 1 })).toBe(false)
    expect(wronglyCounted({ s: 'near', done: 1 })).toBe(false)
  })
})

describe('Maya quote', () => {
  const pair = { from: { id: 'BTC.BTC' }, to: { id: 'ETH.ETH' }, amount: '0.1' }
  it('asks with the tag at 0%, and without it when the name is not registered', async () => {
    const seen = []
    const { mayaQuote } = await import('../src/lib/maya.js')
    globalThis.fetch = async (u) => { seen.push(String(u)); return /affiliate=/.test(u) ? json({ error: 'bad affiliate params: invalid affiliate mayaname or address: merit is not recognizable' }, 400) : json({ expected_amount_out: '1' }) }
    expect((await mayaQuote(pair)).expected_amount_out).toBe('1')
    expect(seen[0]).toMatch(/affiliate=merit&affiliate_bps=0/)
    await mayaQuote(pair)
    expect(seen.length).toBe(3) // the tag rests, so the second quote asks once
  })
  it('passes other errors on', async () => {
    const { mayaQuote } = await import('../src/lib/maya.js')
    globalThis.fetch = async () => json({ error: "trading is halted, can't process swap" }, 400)
    await expect(mayaQuote(pair)).rejects.toThrow(/halted/)
  })
})
