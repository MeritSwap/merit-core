// Address checksums, tested against addresses made by independent libraries and one-character typos of them.
import { describe, test, expect } from 'vitest';
import { randomBytes } from 'node:crypto';
import { bech32, bech32m } from 'bech32';
import bs58check from 'bs58check';
import bs58 from 'bs58';
import cashaddr from 'cashaddrjs';
import { encodeAccountID } from 'ripple-address-codec';
import { Wallet, getAddress } from 'ethers';
import { isValidAddress } from '../src/lib/address.js';

const b58v = (ver, n = 20) => bs58check.encode(Buffer.concat([Buffer.from(ver), randomBytes(n)]));
const make = () => [
  ['BTC', bech32.encode('bc', [0, ...bech32.toWords(randomBytes(20))])],
  ['BTC', bech32.encode('bc', [0, ...bech32.toWords(randomBytes(32))])],
  ['BTC', bech32m.encode('bc', [1, ...bech32m.toWords(randomBytes(32))])],
  ['BTC', b58v([0x00])], ['BTC', b58v([0x05])],
  ['LTC', bech32.encode('ltc', [0, ...bech32.toWords(randomBytes(20))])], ['LTC', b58v([0x30])], ['LTC', b58v([0x32])],
  ['BCH', cashaddr.encode('bitcoincash', 'P2PKH', randomBytes(20))],
  ['BCH', cashaddr.encode('bitcoincash', 'P2SH', randomBytes(20)).replace('bitcoincash:', '')],
  ['DOGE', b58v([0x1e])], ['DOGE', b58v([0x16])], ['DASH', b58v([0x4c])],
  ['ZEC', b58v([0x1c, 0xb8])], ['ZEC', b58v([0x1c, 0xbd])], ['ZEC', bech32m.encode('u', bech32m.toWords(randomBytes(80)), 1000)],
  ['TRON', b58v([0x41])], ['XRP', encodeAccountID(randomBytes(20))], ['SOL', bs58.encode(randomBytes(32))],
  ['GAIA', bech32.encode('cosmos', bech32.toWords(randomBytes(20)))], ['THOR', bech32.encode('thor', bech32.toWords(randomBytes(20)))],
  ['ADA', bech32.encode('addr', bech32.toWords(Buffer.concat([Buffer.from([1]), randomBytes(56)])), 1000)],
  ['ETH', Wallet.createRandom().address],
];
const valid = Array.from({ length: 20 }, make).flat();
const KNOWN = [
  ['BTC', 'bc1qar0srrr7xfkvy5l643lydnw9re59gtzzwf5mdq'], ['BTC', '1A1zP1eP5QGefi2DMPTfTL5SLmv7DivfNa'], ['BTC', '3J98t1WpEZ73CNmQviecrnyiWrnqRhWNLy'],
  ['BTC', 'bc1p5d7rjq7g6rdk2yhzks9smlaqtedr4dekq08ge8ztwac72sfr9rusxg3297'], ['ETH', '0x5aAeb6053F3E94C9b9A09f33669435E7Ef1BeAed'],
  ['BCH', 'bitcoincash:qpm2qsznhks23z7629mms6s4cwef74vcwvy22gdx6a'], ['XRP', 'rHb9CJAWyB4rj91VRWn96DkukG4bwdtyTh'],
];

describe('valid addresses are accepted', () => {
  test(`${valid.length} generated + ${KNOWN.length} well-known addresses`, () => {
    const rejected = [...valid, ...KNOWN].filter(([c, a]) => !isValidAddress(c, a));
    expect(rejected).toEqual([]);
  });
  test('all-lowercase EVM address (no checksum) is accepted', () => expect(isValidAddress('BASE', Wallet.createRandom().address.toLowerCase())).toBe(true));
});

describe('one-character typos are rejected', () => {
  const evmValid = (m) => { const h = m.slice(2); if (h === h.toLowerCase() || h === h.toUpperCase()) return true; try { return getAddress(m) === m; } catch { return false; } };
  const B58 = '123456789ABCDEFGHJKLMNPQRSTUVWXYZabcdefghijkmnopqrstuvwxyz', BECH = 'qpzry9x8gf2tvdw0s3jn54khce6mua7l';
  // Returns a one-character typo of a, or null when none of 200 draws is a real typo (an EVM address with almost no
  // letters, where nearly every change still passes the checksum). Bounded so such an address can't recurse forever.
  const typo = (a, tries = 200) => {
    if (tries <= 0) return null;
    const evm = a.startsWith('0x');
    const body = a.includes(':') ? a.indexOf(':') + 1 : 0;
    const bechLike = /^(bc1|ltc1|cosmos1|thor1|addr1|u1|bitcoincash:|[qp][02-9ac-hj-np-z]{41}$)/i.test(a);
    const from = evm ? 2 : bechLike ? body + a.slice(body).lastIndexOf('1') + 1 : 1;
    const i = from + Math.floor(Math.random() * (a.length - from));
    const pool = evm ? '0123456789abcdef' : bechLike ? BECH : B58;
    let c; do { c = pool[Math.floor(Math.random() * pool.length)]; } while (c.toLowerCase() === a[i].toLowerCase());
    if (evm && /[a-f]/i.test(c) && a[i] === a[i].toUpperCase()) c = c.toUpperCase();
    const m = a.slice(0, i) + c + a.slice(i + 1);
    // EIP-55 can't catch every typo: one that leaves all letters in one case is a valid unchecksummed address, and
    // with few letters a changed digit can still match the checksum by chance. Such typos are valid for every
    // wallet (ethers agrees), so they say nothing about this check: draw another one.
    if (evm && evmValid(m)) return typo(a, tries - 1);
    return m;
  };
  // Solana and Monero have no checksum; all-lowercase EVM addresses neither
  const checked = valid.filter(([c, a]) => !['SOL', 'XMR'].includes(c) && !(a.startsWith('0x') && a.slice(2) === a.slice(2).toLowerCase()));
  test(`${checked.length * 5} typos of checksummed addresses`, () => {
    const missed = [];
    for (const [c, a] of checked) for (let k = 0; k < 5; k++) { const m = typo(a); if (m !== null && isValidAddress(c, m)) missed.push([c, a, m]); }
    expect(missed).toEqual([]);
  });
});

describe('everything else is rejected', () => {
  test.each([['NEAR', 'alice.near'], ['BTC', 'bc1qar0srrr7xfkvy5l643lydnw9re59gtzzwf5mdQ'], ['BTC', ''], ['ETH', '0x123'], ['SOL', '0'.repeat(44)]])(
    '%s %s', (c, a) => expect(isValidAddress(c, a)).toBe(false));
});
