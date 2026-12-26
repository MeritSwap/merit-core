// One completed Layerswap swap counts once. Its id used to be taken as typed, so the same swap sent again with the id
// in capitals was counted a second time (seen 2026-12-25).
import { describe, it, expect, afterEach } from 'vitest'
import { verifyDone, badRecords, handMade } from '../functions/_shared/short.js'

const realFetch = globalThis.fetch
afterEach(() => { globalThis.fetch = realFetch })
const ID = 'c9097bb9-e1f2-4e68-bf88-8bb330f2f2eb', TO = '0xebabd9d210ee0854b742323552187736ff92cac1', T0 = Date.parse('2026-12-21T21:48:26Z')
const sw = (o = {}) => ({ id: ID, status: 'completed', created_date: '2026-12-21T21:48:26.932333+00:00', destination_address: TO, metadata: { reference_id: 'meritswap-1797889707476' },
  transactions: [{ type: 'input', transaction_hash: '0x' + 'a'.repeat(64), amount_in_usd: 19.18 }, { type: 'output', transaction_hash: '0x' + 'b'.repeat(64), timestamp: '2026-12-21T21:53:47Z' }], ...o })
const run = (rec = {}, s = sw(), created = T0) => {
  globalThis.fetch = async () => new Response(JSON.stringify({ data: { swap: s } }), { headers: { 'content-type': 'application/json' } })
  return verifyDone({ s: 'layerswap', i: ID, a: '0x1', d: TO, n: '0.013', c: created, f: { id: 'ARB.ETH' }, t: { id: 'BSC.BNB' }, ...rec }, { LAYERSWAP_API_KEY: 'k' }, created)
}

describe('Layerswap volume', () => {
  it('counts a swap opened here, under one id however it is typed', async () => {
    const a = await run()
    expect(a).toMatchObject({ ok: true, usd: 19.18, ref: `layerswap:${ID}` })
    expect((await run({ i: ID.toUpperCase() })).ref).toBe(a.ref)
    expect(await run({ d: '0xEbabd9d210EE0854b742323552187736Ff92cAc1' })).toMatchObject({ ok: true })
  })
  it('refuses a record made after the swap, for another recipient, or a swap opened elsewhere', async () => {
    expect(await run({}, sw(), T0 + 4 * 86400e3)).toBe(null)
    expect(await run({ d: '0x000000000000000000000000000000000000dead' })).toBe(null)
    expect(await run({}, sw({ metadata: { reference_id: 'other-1' } }))).toBe(null)
    expect(await run({}, sw({ metadata: null }))).toBe(null)
    expect(await run({}, sw({ id: ID.replace('c', 'd') }))).toBe(null)
  })
})

describe('badRecords', () => {
  const k = (name, m) => ({ name, metadata: { done: 1, s: 'layerswap', xi: '0xA', xo: '0xB', ...m } })
  it('keeps the first record of a swap and names the later ones', () => {
    expect([...badRecords([k('t:3', { done: 3, xi: '0xa' }), k('t:1'), k('t:2', { done: 2 })])]).toEqual(['t:2', 't:3'])
  })
  it('leaves other swaps alone: batch payouts share transactions, and some routes report none', () => {
    expect(badRecords([k('t:1', { s: 'near' }), k('t:2', { s: 'near' }), k('t:3', { xo: '' }), k('t:4', { xo: '' }), k('t:5', { xo: '0xC' }), k('t:6', { dup: 1 }), { name: 't:7' }]).size).toBe(0)
    expect([...badRecords([k('t:1', { s: 'maya', rf: 1 }), k('t:2', { s: 'maya' })])]).toEqual(['t:2'])
  })
})

describe('handMade', () => {
  const m = (o) => ({ s: 'near', f: 'BTC', t: 'ETH', n: '0.1', ...o })
  it('refuses amounts no form can send, and Maya swaps the site does not offer', () => {
    for (const n of ['-1e400', '1.5e400', '0', '-1', 'NaN', 'Infinity', '0x10', ' 1', '1,5']) expect(handMade(m({ n }))).toBe(true)
    expect(handMade(m({ s: 'maya', f: 'CACAO', t: 'MAYA' }))).toBe(true)
    expect(handMade(m({ s: 'maya', f: 'BTC', t: 'MAYA.CACAO' }))).toBe(true)
  })
  it('accepts every normal swap', () => {
    for (const n of ['0.1', '5000.00000221', '1', '1e-7', '1000000', undefined, '']) expect(handMade(m({ n }))).toBe(false)
    expect(handMade(m({ s: 'maya', f: 'BTC', t: 'ETH' }))).toBe(false)
    expect(handMade(m({ s: 'maya', f: 'RUNE', t: 'DASH' }))).toBe(false)
  })
})
