import { expect, test } from 'vitest'
import { BPS, UNIT, ceilDiv, payout, premium, rateFromPrice, maxFee,
  assetsForShares, sharesForDeposit, sharesForWithdrawal } from './math'

const amount = 1000n * UNIT
const price = UNIT ** 2n
test.each([
  [100n, 1000n, 2000n, 290000000n, 290n],
  [96n, 1000n, 5000n, 110041659n, 111n],
  [100n, 500n, 8000n, 271250000n, 272n],
])('fee at %i percent with cap %i and utilisation %i', (percent, cap, used, expected, bps) => {
  const fee = premium(amount, UNIT * percent / 100n, price, 30n, 360n, 2000n, cap, used)
  expect(fee).toBe(expected)
  expect(ceilDiv(fee * BPS, amount)).toBe(bps)
  if (percent === 96n) expect(Number(fee) / 1e6).toBeCloseTo(110.05, 1)
})
test('payout truncates at seven decimals and stops at the cap', () => {
  expect(rateFromPrice(price / 5n)).toBe(5n * UNIT)
  expect(payout(amount, UNIT, price - 1n)).toBe(0n)
  expect(payout(111n, UNIT, price * 105n / 100n)).toBe(5n)
  expect(payout(amount, 2n * UNIT, price)).toBe(amount / 10n)
  expect(maxFee(100n)).toBe(103n)
})

test('withdrawing a dollar amount never returns less than asked', () => {
  const pool = {assets: 199_981_800_000n, locked: 100_000_000n, shares: 200_000_000_000_007n}
  for (const amount of [1n, 7n, 10_000_000n, 123_456_789n]) {
    const shares = sharesForWithdrawal(amount, pool)
    expect(assetsForShares(shares, pool)).toBeGreaterThanOrEqual(amount)
    expect(assetsForShares(shares - 1n, pool)).toBeLessThan(amount)
  }
  expect(sharesForDeposit(10_000_000n, {assets: 0n, locked: 0n, shares: 0n})).toBe(10_000_000_000n)
})
