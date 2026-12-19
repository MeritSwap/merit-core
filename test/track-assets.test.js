// A tracking record whose assets hold only an id must still decode to assets the page can render.
import { describe, it, expect } from 'vitest'
import { decodeTrack, encodeTrack, fullAsset } from '../src/lib/track.js'

const enc = (o) => Buffer.from(JSON.stringify(o)).toString('base64').replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '')

describe('assets in tracking records', () => {
  it('fills in chain and symbol from the id', () => {
    expect(fullAsset({ id: 'BTC.BTC' })).toMatchObject({ id: 'BTC.BTC', chain: 'BTC', symbol: 'BTC' })
    expect(fullAsset({ id: 'ETH.USDC-0XA0B8' })).toMatchObject({ chain: 'ETH', symbol: 'USDC' })
    expect(fullAsset({ id: 'X', symbol: 5 })).toMatchObject({ chain: 'X', symbol: 'X' })
    expect(fullAsset(null)).toBe(null)
  })
  it('keeps a full asset unchanged', () => {
    const a = { id: 'ETH.USDC-0XA0B8', chain: 'ETH', symbol: 'USDC', address: '0xa0b8' }
    expect(fullAsset(a)).toEqual(a)
  })
  it('decodes a hand-made record with id-only assets', () => {
    const ch = decodeTrack(enc({ v: 1, s: 'thorchain', a: 'bc1qx', n: '0.01', f: { id: 'BTC.BTC' }, t: { id: 'ETH.ETH' }, d: '0x3333' }))
    expect(ch.from).toMatchObject({ symbol: 'BTC', chain: 'BTC' })
    expect(ch.to).toMatchObject({ symbol: 'ETH', chain: 'ETH' })
  })
  it('round-trips a normal record', () => {
    const ch = { source: 'near', address: 'a', amount: '1', from: { id: 'BTC.BTC', symbol: 'BTC', chain: 'BTC' }, to: { id: 'ETH.ETH', symbol: 'ETH', chain: 'ETH' }, dest: 'd' }
    const back = decodeTrack(encodeTrack(ch))
    expect(back.from).toEqual(ch.from)
    expect(back.to).toEqual(ch.to)
  })
})

