// THORChain wallet-free path: the memo registered with the service must keep our recipient, coin, fee and minimum.
import { describe, test, expect, vi, beforeEach } from 'vitest';
const reg = { memo: '' };
vi.mock('../src/lib/thor', async (orig) => {
  const real = await orig();
  return {
    ...real,
    isMemolessHalted: async () => false,
    fetchQuote: async () => ({ memo: '=:e:0x86d526d6624AbC0178cF7296cD538Ecc080A95F1:0/1/0:merit:0', expected_amount_out: '100000000', fees: { slippage_bps: 5 } }),
    createDepositChannel: async ({ memo, amount }) => ({ address: 'bc1qar0srrr7xfkvy5l643lydnw9re59gtzzwf5mdq', amount: String(amount), memo: reg.memo || memo }),
  };
});
vi.mock('../src/lib/verify', () => ({ verifyThorAddress: async () => true, verifyMayaAddress: async () => true }));
const { openChannel } = await import('../src/lib/open.js');
const D = '0x86d526d6624AbC0178cF7296cD538Ecc080A95F1';
const go = () => openChannel({ src: 'thorchain', amt: '0.01', q: { expected_amount_out: '100000000' }, from: { id: 'BTC.BTC', chain: 'BTC', symbol: 'BTC' }, to: { id: 'ETH.ETH', chain: 'ETH', symbol: 'ETH' }, dest: D, refundAddr: 'bc1qxy2kgdygjrsqtzq2n0yrf2493p83kkfjhx0wlh', slippage: 100 });
beforeEach(() => { reg.memo = ''; });
describe('THORChain wallet-free open', () => {
  test('memo registered as built passes', async () => { await expect(go()).resolves.toMatchObject({ source: 'thorchain' }); });
  test('registered memo with a lower minimum is blocked', async () => { reg.memo = `=:e:${D}:1/1/0:merit:0`; await expect(go()).rejects.toThrow(/minimum payout/); });
  test('registered memo for another coin is blocked', async () => { reg.memo = `=:b:${D}:99000000/1/0:merit:0`; await expect(go()).rejects.toThrow(/coin/); });
  test('registered memo with a fee is blocked', async () => { reg.memo = `=:e:${D}:99000000/1/0:evil:100`; await expect(go()).rejects.toThrow(/fee/); });
});

describe('refund part and limit in the memo', () => {
  test('quote memo with a foreign refund address is blocked', async () => {
    reg.memo = `=:e:${D}/bc1qxy2kgdygjrsqtzq2n0yrf2493p83kkfjhx0wlh:99000000/1/0:merit:0`;
    await expect(go()).rejects.toThrow(/refund address/);
  });
  test('registered memo with a much higher minimum (forced refund) is blocked', async () => {
    reg.memo = `=:e:${D}:990000000000/1/0:merit:0`;
    await expect(go()).rejects.toThrow(/minimum payout/);
  });
});
