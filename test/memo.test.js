// The THORChain/Maya memo must pay the recipient in its DEST field, not just mention the address somewhere.
import { describe, test, expect } from 'vitest';
import { memoHasDest } from '../src/lib/guard.js';
import { memoLimit } from '../src/lib/guard.js';

const U = '0x86d526d6624AbC0178cF7296cD538Ecc080A95F1';
const E = '0x1111111111111111111111111111111111111111';
const BTC = 'bc1qar0srrr7xfkvy5l643lydnw9re59gtzzwf5mdq';
const BCH = 'bitcoincash:qpm2qsznhks23z7629mms6s4cwef74vcwvy22gdx6a';
const ok = (memo, dest) => expect(() => memoHasDest(memo, dest)).not.toThrow();
const bad = (memo, dest) => expect(() => memoHasDest(memo, dest)).toThrow(/Security check failed/);

describe('accepts real swap memos', () => {
  test('normal swap', () => ok(`=:ETH.ETH:${U}:0/1/0:merit:0`, U));
  test('short asset, lowercase address', () => ok(`=:e:${U.toLowerCase()}:12345/3/0`, U));
  test('SWAP prefix', () => ok(`SWAP:BTC.BTC:${BTC}:0`, BTC));
  test('limit swap =<', () => ok(`=<:ETH.ETH:${U}:100/14400/0`, U));
  test('a refund part inside the memo is refused', () => bad(`=:BTC.BTC:${BTC}/${U}:0/1/0`, BTC));
  test('BCH with cashaddr prefix', () => ok(`=:BCH.BCH:${BCH}:0/1/0`, BCH));
  test('BCH prefix only in the typed address', () => ok(`=:BCH.BCH:${BCH.slice(12)}:0/1/0`, BCH));
});

describe('rejects tampered memos', () => {
  test('user address only in the affiliate field', () => bad(`=:ETH.ETH:${E}:0/1/0:${U}:0`, U));
  test('user address only as the refund', () => bad(`=:ETH.ETH:${E}/${U}:0/1/0`, U));
  test('address with extra characters', () => bad(`=:ETH.ETH:${U}ff:0/1/0`, U));
  test('not a swap (add liquidity)', () => bad(`+:ETH.ETH:${U}`, U));
  test('empty memo', () => bad('', U));
  test('empty destination', () => bad('=:ETH.ETH::0', ''));
});

describe('memoLimit', () => {
  test('reads the limit', () => expect(memoLimit('=<:ETH.ETH:0xabc:12345/600/0')).toBe(12345));
  test('reads the e-shorthand', () => expect(memoLimit('=:ETH.ETH:0xabc:123e4/1/0')).toBe(1230000));
  test('BCH prefix does not shift the fields', () => expect(memoLimit('=:BCH.BCH:bitcoincash:qr95sy3j:777/1/0')).toBe(777));
  test('missing limit is null', () => expect(memoLimit('=:ETH.ETH:0xabc')).toBe(null));
  test('garbage limit is null', () => expect(memoLimit('=:ETH.ETH:0xabc:abc/1/0')).toBe(null));
});
