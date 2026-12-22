# Contract interface

One `floor` contract is one vault with one token and one price oracle, all fixed at deployment. Two are deployed:

- **live** reads Reflector's testnet FX feed.
- **replay** reads `replay-oracle`, which loops through real 2025 rates with 10 seconds standing in for one trading day.

They share a free test token and nothing else.

## Units

| Value | Type | Unit |
|---|---|---|
| Token amounts, premium, payout | `i128` | 7 decimals |
| `floor_rate` | `i128` | local currency per 1 USD, 7 decimals (5.50 BRL is `55000000`) |
| Oracle prices, `fixing` | `i128` | USD per 1 unit of local currency, 14 decimals |
| `*_bps` | `u32` | 1/100 of a percent |
| Times | `u64` | unix seconds |

## Types

```rust
struct Config {
    token: Address, oracle: Address,
    cap_bps: u32,             // most a floor can pay, as a share of the protected amount (1000 = 10%)
    min_strike_bps: u32,      // lowest floor allowed, as a share of today's rate (9000 = 90%); the highest is 100%
    max_utilisation_bps: u32, // most of the vault that may be locked
    max_price_age: u64, min_tenor: u64, max_tenor: u64,
    year_secs: u64,           // seconds in a pricing year; short in the replay
    grace: u64,               // wait after expiry before a floor with no fixing can be refunded
    market_hours: bool,       // no sales or expiries while the FX market is closed for the weekend
}
struct CurrencyConfig { vol_bps: u32, max_locked_bps: u32 }
struct Quote { price: i128, spot_rate: i128, premium: i128, max_payout: i128 }
enum Status { Open = 0, Settled = 1, Refunded = 2 }          // u32 enum
struct Policy {
    id: u64, beneficiary: Address, refund_to: Address, currency: Symbol,
    amount: i128, floor_rate: i128, premium: i128, max_payout: i128,
    bought_at: u64, expiry: u64, status: Status, payout: i128,
}
struct Vault { assets: i128, locked: i128, shares: i128, paused: bool, policies: u64 }
struct Position { shares: i128, withdrawable: i128, best_case: i128 }
```

## Functions

```rust
__constructor(admin: Address, config: Config, currencies: Map<Symbol, CurrencyConfig>)

// Floors
quote(currency: Symbol, amount: i128, floor_rate: i128, expiry: u64) -> Quote
buy(payer: Address, beneficiary: Address, currency: Symbol, amount: i128, floor_rate: i128, expiry: u64, max_premium: i128) -> u64
pay(payer: Address, worker: Address, currency: Symbol, amount: i128, floor_rate: i128, expiry: u64, max_premium: i128) -> u64
fix(currency: Symbol, expiry: u64) -> i128   // anyone; records the settlement price
settle(id: u64) -> i128                      // anyone; pays the beneficiary, returns the payout
refund(id: u64) -> i128                      // anyone; only if no fixing could be recorded within `grace`

// Vault
deposit(owner: Address, amount: i128, min_shares: i128) -> i128
withdraw(owner: Address, shares: i128, min_amount: i128) -> i128

// Views
config() -> Config
currencies() -> Map<Symbol, CurrencyConfig>
vault() -> Vault
position(owner: Address) -> Position
policy(id: u64) -> Policy
policies_of(beneficiary: Address, start: u32, limit: u32) -> Vec<Policy>   // newest first, limit <= 20
fixing(currency: Symbol, expiry: u64) -> Option<i128>

// Admin: can stop new sales and change pricing for future floors. Cannot move funds or change a sold floor.
set_paused(paused: bool)
set_currency(currency: Symbol, config: CurrencyConfig)
```

`buy` takes `max_premium` (or the maximum payout, if lower) and returns the unused part in the same transaction. The
premium changes every second, so a payer cannot sign for the exact figure.

`pay` sends a paycheck with the floor attached: the worker gets `amount - premium` at once, plus a floor on `amount`.

`expiry` must be a multiple of the oracle's `resolution()` (300 live, 10 replay).

## Errors

1 InvalidConfig, 2 InvalidAmount, 3 UnknownCurrency, 4 InvalidFloorRate, 5 InvalidExpiry, 6 MarketClosed, 7 StalePrice,
8 NoPrice, 9 PremiumTooHigh, 10 VaultFull, 11 Paused, 12 NotFound, 13 NotOpen, 14 NotExpired, 15 StillRecoverable,
16 Slippage, 17 InsufficientShares

## Maths

With `K` the floor rate and `P` the oracle price, both as plain numbers:

- **Fixing**: the mean of the three prints at `expiry - 2r`, `expiry - r` and `expiry`, where `r` is the oracle resolution.
- **Payout**: `amount * min(max(K * P - 1, 0), cap)`. `K * P - 1` is rounded down to 9 decimals first, then the result
  is rounded down.
- **Premium**: let `r = K * P`, `d = r - 1`, `h = r * vol * sqrt(3 * tenor / year)`. Treat the future rate as uniform
  within `±h`: `C(x) = 0` if `x <= -h`, `x` if `x >= h`, else `(x + h)^2 / 4h`. The expected payout is
  `E = C(d) - C(d - cap)`. With `u` the share of the vault locked after the sale, the rate is
  `E * (1.10 + 0.50 * u^2) + 0.01 * cap`, rounded up. It can never exceed `cap`.
- **Vault shares**: deposits are priced as if no open floor pays out (`assets`), withdrawals as if every open floor pays
  its maximum (`assets - locked`). A depositor therefore cannot buy into unearned premiums or leave ahead of a loss.
  While any floor is open, a withdrawal must leave at least 1,000 * 10^7 shares behind (about 1 USD at launch).

## Settlement window

Reflector keeps about 24 hours of prices. Anyone can call `fix` or `settle` in that time, and a recorded fixing is final.
If nobody does, the price is gone: the floor can no longer pay out and only its premium can be refunded. Run
`scripts/keeper.mjs` so that this never depends on the buyer.

## Rent

Buying a floor pays storage rent for that floor until a week after payday. The contracts' own rent is paid by the
operator with `scripts/extend.mjs`.

## Test token

`test-dollar` is a SEP-41 token with 7 decimals, symbol `tUSD`, and an open `faucet(to: Address)` that mints 5,000 tUSD.
