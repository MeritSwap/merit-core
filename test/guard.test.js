// Deposit address sanity, price protection and the market-price loss guard.
import { describe, test, expect } from 'vitest';
import { saneDeposit, sameAmount, notWorse, minOutNotWorse, valueLoss, lossBlocks } from '../src/lib/guard.js';

const BTC = 'bc1qar0srrr7xfkvy5l643lydnw9re59gtzzwf5mdq';

describe('saneDeposit', () => {
  test('valid deposit address passes', () => expect(saneDeposit({ address: BTC }, { chain: 'BTC', dest: '0xabc' }).address).toBe(BTC));
  test('garbage address is blocked', () => expect(() => saneDeposit({ address: 'xyz' }, { chain: 'BTC', dest: '0xabc' })).toThrow(/Security/));
  test('deposit address equal to the refund address is blocked', () =>
    expect(() => saneDeposit({ address: BTC }, { chain: 'BTC', dest: '0xabc', refundAddr: BTC.toUpperCase() })).toThrow(/Security/));
  test('unknown chain is blocked', () => expect(() => saneDeposit({ address: BTC }, { chain: 'NOPE', dest: '0xabc' })).toThrow(/Security/));
});

describe('price protection', () => {
  const q = { expected_amount_out: 1e8 }; // 1.0 shown
  test('fresh quote within slippage passes', () => expect(() => notWorse({ expectedOut: 0.995 }, q, 100)).not.toThrow());
  test('fresh quote below the shown minimum is blocked', () => expect(() => notWorse({ expectedOut: 0.9 }, q, 100)).toThrow(/Price moved/));
  test('route minimum below the shown minimum is blocked', () => expect(() => minOutNotWorse({ minOut: 0.9 }, q, 100)).toThrow(/Price moved/));
  test('route minimum within slippage passes', () => expect(() => minOutNotWorse({ minOut: 0.99 }, q, 100)).not.toThrow());
  test('missing payout amount is blocked', () => expect(() => notWorse({}, q, 100)).toThrow(/Security/));
  test('zero or garbage payout amount is blocked', () => { expect(() => notWorse({ expectedOut: 0 }, q, 100)).toThrow(/Security/); expect(() => notWorse({ expectedOut: 'x' }, q, 100)).toThrow(/Security/); });
  test('missing route minimum is blocked', () => expect(() => minOutNotWorse({}, q, 100)).toThrow(/Security/));
  test('shown quote without a payout is blocked', () => expect(() => notWorse({ expectedOut: 1 }, {}, 100)).toThrow(/Security/));
});

describe('loss guard', () => {
  const m = { priceSrc: 'market', priceUSD: 100 };
  test('30% loss on $1000 is blocked', () => expect(lossBlocks(valueLoss(m, m, 10, 7))).toBe(true));
  test('30% loss on $20 is not blocked (fees on small amounts)', () => expect(lossBlocks(valueLoss(m, m, 0.2, 0.14))).toBe(false));
  test('3% loss is not blocked', () => expect(lossBlocks(valueLoss(m, m, 10, 9.7))).toBe(false));
  test('no market price: no verdict', () => expect(valueLoss({}, m, 1, 1)).toBe(null));
});

describe('sameAmount', () => {
  test('exact amount passes', () => expect(sameAmount({ amount: '0.0007' }, '0.0007').amount).toBe('0.0007'));
  test('formatting difference passes', () => expect(sameAmount({ amount: '0.00070000' }, 0.0007).amount).toBe('0.00070000'));
  test('route asking for much more is blocked', () => expect(() => sameAmount({ amount: '0.00130043' }, '0.0007')).toThrow(/Security/));
  test('route asking for less is blocked', () => expect(() => sameAmount({ amount: '0.0006' }, '0.0007')).toThrow(/Security/));
  test('missing amount is blocked', () => expect(() => sameAmount({}, '0.0007')).toThrow(/Security/));
});
