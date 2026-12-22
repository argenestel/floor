//! Integer maths for pricing and settlement. No storage and no host calls, so it is easy to test.
//!
//! Ratios use a fixed-point scale of `SCALE` (1e9 = 100%).

pub const SCALE: i128 = 1_000_000_000;
const BPS: i128 = 10_000;

/// `floor_rate` has 7 decimals and prices have 14, so their product has 21.
const RATE_TIMES_PRICE: i128 = 1_000_000_000_000_000_000_000;
/// Brings a rate times price product down to `SCALE`.
const TO_SCALE: i128 = RATE_TIMES_PRICE / SCALE;

/// Shares that exist only in the maths. They make it unprofitable to inflate the share price before
/// another deposit lands.
const VIRTUAL_SHARES: i128 = 1_000;
const VIRTUAL_ASSETS: i128 = 1;

/// How the floor compares with a price: 100% means the floor equals the price.
pub fn moneyness(floor_rate: i128, price: i128) -> i128 {
    floor_rate * price / TO_SCALE
}

/// Local currency per USD with 7 decimals, from a price in USD per local unit.
pub fn spot_rate(price: i128) -> i128 {
    RATE_TIMES_PRICE / price
}

/// What a floor pays for a given settlement price. Rounds down.
pub fn payout(amount: i128, floor_rate: i128, fixing: i128, max_payout: i128) -> i128 {
    let shortfall = floor_rate * fixing - RATE_TIMES_PRICE;
    if shortfall <= 0 {
        return 0;
    }
    // Dividing before the last factor keeps this inside i128 and costs under 1e-9 of the amount.
    let owed = amount * (shortfall / TO_SCALE) / SCALE;
    owed.min(max_payout)
}

/// The fee as a share of the protected amount, on `SCALE`. Rounds up and never exceeds the cap.
///
/// `locked` and `assets` describe the vault after the sale, before the fee is added.
pub fn premium_rate(
    moneyness: i128,
    vol_bps: u32,
    cap_bps: u32,
    tenor: u64,
    year: u64,
    locked: i128,
    assets: i128,
) -> i128 {
    let cap = i128::from(cap_bps) * SCALE / BPS;
    // A uniform distribution with standard deviation s spans s * sqrt(3) either side.
    let root = isqrt(3 * i128::from(tenor) * SCALE * SCALE / i128::from(year));
    let half_width = moneyness * i128::from(vol_bps) / BPS * root / SCALE;
    let distance = moneyness - SCALE;
    let expected =
        expected_excess(distance, half_width) - expected_excess(distance - cap, half_width);

    let utilisation = locked * SCALE / assets;
    let load = 11 * SCALE / 10 + utilisation * utilisation / SCALE / 2;
    let rate = div_ceil(expected * load, SCALE) + cap / 100;
    rate.min(cap)
}

/// The mean of `max(x + z, 0)` with `z` uniform within `half_width` of zero.
fn expected_excess(x: i128, half_width: i128) -> i128 {
    if x <= -half_width {
        0
    } else if x >= half_width {
        x
    } else {
        div_ceil((x + half_width) * (x + half_width), 4 * half_width)
    }
}

/// Shares for a deposit, priced as if no open floor pays out.
pub fn shares_for_deposit(amount: i128, assets: i128, shares: i128) -> i128 {
    amount * (shares + VIRTUAL_SHARES) / (assets + VIRTUAL_ASSETS)
}

/// What shares are worth against the given assets.
pub fn assets_for_shares(shares: i128, assets: i128, total_shares: i128) -> i128 {
    shares * (assets + VIRTUAL_ASSETS) / (total_shares + VIRTUAL_SHARES)
}

/// `amount * rate`, rounded up.
pub fn apply_rate(amount: i128, rate: i128) -> i128 {
    div_ceil(amount * rate, SCALE)
}

/// Whether FX is shut for the weekend: Friday 21:00 to Sunday 22:00 UTC.
pub fn market_closed(timestamp: u64) -> bool {
    const HOUR: u64 = 3_600;
    const DAY: u64 = 24 * HOUR;
    const WEEK: u64 = 7 * DAY;
    // The epoch was a Thursday, so shift by three days to count from Monday 00:00.
    let since_monday = (timestamp + 3 * DAY) % WEEK;
    (4 * DAY + 21 * HOUR..6 * DAY + 22 * HOUR).contains(&since_monday)
}

/// Both arguments must be positive, or the numerator zero.
fn div_ceil(numerator: i128, denominator: i128) -> i128 {
    (numerator + denominator - 1) / denominator
}

fn isqrt(value: i128) -> i128 {
    if value < 2 {
        return value;
    }
    let mut guess = 1i128 << ((128 - value.leading_zeros()).div_ceil(2));
    loop {
        let next = (guess + value / guess) / 2;
        if next >= guess {
            return guess;
        }
        guess = next;
    }
}

#[cfg(test)]
mod test {
    use super::*;

    const USD: i128 = 10_000_000;
    const DAY: u64 = 86_400;
    const YEAR_360: u64 = 360 * DAY;

    /// Premium in hundredths of a basis point.
    fn rate(moneyness_bps: i128, cap_bps: u32, utilisation_pct: i128) -> i128 {
        let moneyness = moneyness_bps * SCALE / BPS;
        premium_rate(
            moneyness,
            2_000,
            cap_bps,
            30 * DAY,
            YEAR_360,
            utilisation_pct,
            100,
        ) / 1_000
    }

    #[test]
    fn premium_matches_worked_examples() {
        assert_eq!(rate(10_000, 1_000, 20), 29_000);
        assert_eq!(rate(9_600, 1_000, 50), 11_004);
        assert_eq!(rate(10_000, 500, 80), 27_125);
    }

    #[test]
    fn premium_rises_with_floor_tenor_volatility_and_utilisation() {
        let price = |m: i128, vol, days: u64, used| {
            premium_rate(m * SCALE / BPS, vol, 1_000, days * DAY, YEAR_360, used, 100)
        };
        let base = price(9_800, 1_500, 30, 20);
        assert!(price(9_900, 1_500, 30, 20) > base);
        assert!(price(9_800, 1_600, 30, 20) > base);
        assert!(price(9_800, 1_500, 40, 20) > base);
        assert!(price(9_800, 1_500, 30, 60) > base);
    }

    #[test]
    fn premium_stays_below_the_cap_at_the_extremes() {
        let rate = premium_rate(SCALE, 50_000, 1_000, 90 * DAY, YEAR_360, 100, 100);
        assert!(rate > 0 && rate < SCALE / 10);
    }

    #[test]
    fn payout_makes_the_paycheck_whole() {
        // 2,000 USD, floor 5.50, payday rate 5.20.
        let amount = 2_000 * USD;
        let fixing = 100_000_000_000_000 * 100 / 520;
        let paid = payout(amount, 5_5000000, fixing, amount / 10);
        assert_eq!(paid / 100_000, 11_538); // 115.38 USD
        let local = (amount + paid) * 520 / 100;
        assert!((11_000 * USD - local).abs() < 1_000);
    }

    #[test]
    fn payout_is_zero_above_the_floor_and_capped_below_it() {
        let amount = 1_000 * USD;
        assert_eq!(
            payout(amount, 5_5000000, 100_000_000_000_000 / 6, amount / 10),
            0
        );
        assert_eq!(
            payout(amount, 5_5000000, 100_000_000_000_000 / 3, amount / 10),
            amount / 10
        );
    }

    #[test]
    fn weekend_edges() {
        const FRIDAY: u64 = 1_798_156_800; // 25 December 2026, 00:00 UTC
        assert!(!market_closed(FRIDAY + 21 * 3_600 - 1));
        assert!(market_closed(FRIDAY + 21 * 3_600));
        assert!(market_closed(FRIDAY + 2 * DAY + 22 * 3_600 - 1));
        assert!(!market_closed(FRIDAY + 2 * DAY + 22 * 3_600));
    }

    #[test]
    fn square_root_is_exact_at_edges() {
        for n in [0i128, 1, 2, 3, 4, 15, 16, 17, 999_999, 1_000_000_007] {
            assert_eq!(isqrt(n * n), n);
            assert_eq!(isqrt(n * n + 2 * n), n);
        }
    }
}
