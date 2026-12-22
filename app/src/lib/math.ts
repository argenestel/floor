export const UNIT = 10_000_000n
export const BPS = 10_000n
const PRICE = UNIT * UNIT
const SCALE = 1_000_000_000n

export const min = (a: bigint, b: bigint) => a < b ? a : b
export const max = (a: bigint, b: bigint) => a > b ? a : b
export const ceilDiv = (a: bigint, b: bigint) => (a + b - 1n) / b
export const rateFromPrice = (price: bigint) => PRICE * UNIT / price
export const priceFromRate = (rate: bigint) => PRICE * UNIT / rate
/** The most to authorise. The demo's rate jumps every 10 seconds, so its fee needs more room. */
export const maxFee = (fee: bigint, replay = false) => fee * (replay ? 150n : 103n) / 100n

export function payout(amount: bigint, floor: bigint, price: bigint, capBps = 1000n) {
  // The contract keeps nine decimals of the shortfall before applying it to the amount.
  const excess = max(0n, floor * price - UNIT * PRICE) * SCALE / (UNIT * PRICE)
  return min(amount * excess / SCALE, amount * capBps / BPS)
}

// Vault shares use the contract's rounding, including its virtual share offset.
const VIRTUAL_SHARES = 1000n
const VIRTUAL_ASSETS = 1n
export type Pool = { assets: bigint; locked: bigint; shares: bigint }

export const sharesForDeposit = (amount: bigint, pool: Pool) =>
  amount * (pool.shares + VIRTUAL_SHARES) / (pool.assets + VIRTUAL_ASSETS)

export const assetsForShares = (shares: bigint, pool: Pool) =>
  shares * (pool.assets - pool.locked + VIRTUAL_ASSETS) / (pool.shares + VIRTUAL_SHARES)

/** The fewest shares that return at least `amount`. */
export const sharesForWithdrawal = (amount: bigint, pool: Pool) =>
  ceilDiv(amount * (pool.shares + VIRTUAL_SHARES), pool.assets - pool.locked + VIRTUAL_ASSETS)

// Integer Newton iteration returns the floor of the square root.
function sqrt(value: bigint) {
  let x = value
  let y = (x + 1n) / 2n
  while (y < x) {
    x = y
    y = (x + value / x) / 2n
  }
  return x
}

// Dimensionless values use 9 decimals. Scale twice before taking a root,
// truncate intermediate divisions, then round the fee up in token units.
export function premium(amount: bigint, floor: bigint, price: bigint,
  tenor: bigint, year: bigint, volBps: bigint, capBps: bigint, utilisationBps: bigint) {
  const r = floor * price * SCALE / (UNIT * PRICE)
  const d = r - SCALE
  const cap = capBps * SCALE / BPS
  const h = r * volBps * sqrt(3n * tenor * SCALE * SCALE / year) / (BPS * SCALE)
  const call = (x: bigint) => x <= -h ? 0n : x >= h ? x : (x + h) ** 2n / (4n * h)
  const expected = call(d) - call(d - cap)
  const factor = 110n * SCALE / 100n + SCALE * utilisationBps ** 2n / (2n * BPS ** 2n)
  const rate = min(cap * SCALE, expected * factor + cap * SCALE / 100n)
  return min(amount * capBps / BPS, ceilDiv(amount * rate, SCALE * SCALE))
}

