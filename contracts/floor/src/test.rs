extern crate std;

use soroban_sdk::{
    contract, contractimpl, map, symbol_short,
    testutils::{Address as _, Ledger},
    token::{StellarAssetClient, TokenClient},
    Address, Env, Symbol,
};

use crate::{
    oracle::{Asset, PriceData},
    Config, CurrencyConfig, Error, Floor, FloorClient, Status,
};

const USD: i128 = 10_000_000;
const DAY: u64 = 86_400;
const STEP: u64 = 300;
/// Wednesday 23 December 2026, 12:00 UTC.
const NOW: u64 = 1_798_027_200;
/// Saturday 26 December 2026, 00:00 UTC.
const WEEKEND: u64 = 1_798_243_200;
/// Sunday 27 December 2026, 22:00 UTC.
const REOPENING: u64 = WEEKEND + DAY + 22 * 3_600;
const BRL: Symbol = symbol_short!("BRL");
const MXN: Symbol = symbol_short!("MXN");

/// A feed that returns one price for all times until it is changed, blanked or broken.
#[contract]
struct FakeOracle;

#[contractimpl]
impl FakeOracle {
    /// Zero means prices are missing. A negative price makes the feed fail outright.
    pub fn set(env: Env, price: i128) {
        env.storage()
            .instance()
            .set(&symbol_short!("price"), &price);
    }

    pub fn set_age(env: Env, age: u64) {
        env.storage().instance().set(&symbol_short!("age"), &age);
    }

    pub fn lastprice(env: Env, asset: Asset) -> Option<PriceData> {
        let age = env.storage().instance().get(&symbol_short!("age"));
        let timestamp = env.ledger().timestamp() - age.unwrap_or(0);
        Self::price(env, asset, timestamp)
    }

    pub fn price(env: Env, _asset: Asset, timestamp: u64) -> Option<PriceData> {
        let price: i128 = env.storage().instance().get(&symbol_short!("price"))?;
        assert!(price >= 0);
        (price > 0).then_some(PriceData { price, timestamp })
    }

    pub fn decimals(_env: Env) -> u32 {
        14
    }

    pub fn resolution(_env: Env) -> u32 {
        STEP as u32
    }
}

struct Setup<'a> {
    env: Env,
    floor: FloorClient<'a>,
    oracle: FakeOracleClient<'a>,
    token: TokenClient<'a>,
    mint: StellarAssetClient<'a>,
    lender: Address,
    worker: Address,
}

/// USD per unit of local currency with 14 decimals, from local cents per USD.
fn price(cents_per_usd: i128) -> i128 {
    100_000_000_000_000 * 100 / cents_per_usd
}

/// Local currency per USD with 7 decimals, from local cents per USD.
fn rate(cents_per_usd: i128) -> i128 {
    cents_per_usd * USD / 100
}

/// A vault with 10,000 USD deposited, a rate of 6.00, and a worker holding 10,000 USD.
fn setup<'a>() -> Setup<'a> {
    let env = Env::default();
    env.mock_all_auths();
    env.ledger().set_timestamp(NOW);

    let issuer = Address::generate(&env);
    let token = env.register_stellar_asset_contract_v2(issuer).address();
    let oracle_id = env.register(FakeOracle, ());
    let oracle = FakeOracleClient::new(&env, &oracle_id);
    oracle.set(&price(600));

    let config = Config {
        token: token.clone(),
        oracle: oracle_id,
        cap_bps: 1_000,
        min_strike_bps: 9_000,
        max_utilisation_bps: 8_000,
        max_price_age: 900,
        min_tenor: 3_600,
        max_tenor: 90 * DAY,
        year_secs: 365 * DAY,
        grace: DAY,
        market_hours: true,
    };
    let currency = CurrencyConfig {
        vol_bps: 1_700,
        max_locked_bps: 5_000,
    };
    let currencies = map![&env, (BRL, currency.clone()), (MXN, currency)];
    let admin = Address::generate(&env);
    let id = env.register(Floor, (admin, config, currencies));

    let setup = Setup {
        floor: FloorClient::new(&env, &id),
        oracle,
        token: TokenClient::new(&env, &token),
        mint: StellarAssetClient::new(&env, &token),
        lender: Address::generate(&env),
        worker: Address::generate(&env),
        env,
    };
    setup.mint.mint(&setup.lender, &(10_000 * USD));
    setup.mint.mint(&setup.worker, &(10_000 * USD));
    setup.floor.deposit(&setup.lender, &(10_000 * USD), &0);
    setup
}

impl Setup<'_> {
    fn buy(&self, currency: Symbol, dollars: i128, cents: i128, expiry: u64) -> u64 {
        self.floor.buy(
            &self.worker,
            &self.worker,
            &currency,
            &(dollars * USD),
            &rate(cents),
            &expiry,
            &i128::MAX,
        )
    }

    fn quote_error(
        &self,
        currency: Symbol,
        dollars: i128,
        cents: i128,
        expiry: u64,
    ) -> Option<Error> {
        self.floor
            .try_quote(&currency, &(dollars * USD), &rate(cents), &expiry)
            .err()
            .map(|error| error.unwrap())
    }

    /// The vault holds exactly what it says, and can pay every open floor in full.
    fn assert_solvent(&self) {
        let vault = self.floor.vault();
        assert_eq!(self.token.balance(&self.floor.address), vault.assets);
        assert!(vault.assets >= vault.locked);
        assert!(vault.locked >= 0);
    }
}

#[test]
fn pays_the_difference_when_the_rate_falls() {
    let s = setup();
    let expiry = NOW + 7 * DAY;
    let id = s.buy(BRL, 2_000, 582, expiry);
    let premium = s.floor.policy(&id).premium;
    assert!(premium > 0);
    assert_eq!(s.token.balance(&s.worker), 10_000 * USD - premium);
    assert_eq!(s.floor.vault().locked, 200 * USD);
    s.assert_solvent();

    s.env.ledger().set_timestamp(expiry);
    s.oracle.set(&price(560));
    let paid = s.floor.settle(&id);

    // The paycheck plus the payout buys what it would have at the floor, to within a cent.
    let local = (2_000 * USD + paid) * 560 / 100;
    assert!((local - 2_000 * USD * 582 / 100).abs() < USD / 100);
    assert_eq!(s.token.balance(&s.worker), 10_000 * USD - premium + paid);
    assert_eq!(s.floor.vault().locked, 0);
    assert_eq!(s.floor.policy(&id).status, Status::Settled);
    s.assert_solvent();
}

#[test]
fn pays_nothing_when_the_rate_holds_and_the_cap_when_it_crashes() {
    let s = setup();
    let expiry = NOW + 7 * DAY;
    let held = s.buy(BRL, 1_000, 582, expiry);
    let crashed = s.buy(MXN, 1_000, 582, expiry);
    s.env.ledger().set_timestamp(expiry);
    s.oracle.set(&price(590));
    s.floor.fix(&BRL, &expiry);
    s.oracle.set(&price(300));
    assert_eq!(s.floor.settle(&held), 0);
    assert_eq!(s.floor.settle(&crashed), 100 * USD);
    s.assert_solvent();
}

#[test]
fn a_recorded_fixing_is_final() {
    let s = setup();
    let expiry = NOW + 7 * DAY;
    s.env.ledger().set_timestamp(expiry);
    let first = s.floor.fix(&BRL, &expiry);
    s.oracle.set(&price(300));
    assert_eq!(s.floor.fix(&BRL, &expiry), first);
    assert_eq!(s.floor.fixing(&BRL, &expiry), Some(first));
}

#[test]
fn settles_once_and_only_after_payday() {
    let s = setup();
    let expiry = NOW + 7 * DAY;
    let id = s.buy(BRL, 1_000, 582, expiry);
    s.env.ledger().set_timestamp(expiry - 1);
    assert_eq!(s.floor.try_settle(&id), Err(Ok(Error::NotExpired)));
    assert_eq!(s.floor.try_fix(&BRL, &expiry), Err(Ok(Error::NotExpired)));
    s.env.ledger().set_timestamp(expiry);
    s.floor.settle(&id);
    assert_eq!(s.floor.try_settle(&id), Err(Ok(Error::NotOpen)));
    assert_eq!(s.floor.try_refund(&id), Err(Ok(Error::NotOpen)));
    assert_eq!(s.floor.try_settle(&99), Err(Ok(Error::NotFound)));
}

#[test]
fn refunds_only_when_no_price_can_be_recorded() {
    let s = setup();
    let expiry = NOW + 7 * DAY;
    let missing = s.buy(BRL, 1_000, 582, expiry);
    let broken = s.buy(MXN, 1_000, 582, expiry);
    let refund_error = |id: u64| s.floor.try_refund(&id).err().map(|error| error.unwrap());

    // A price exists, so the floor has to settle.
    s.env.ledger().set_timestamp(expiry + DAY);
    assert_eq!(refund_error(missing), Some(Error::StillRecoverable));

    // No price, but the oracle still has time to recover.
    s.oracle.set(&0);
    s.env.ledger().set_timestamp(expiry + DAY - 1);
    assert_eq!(refund_error(missing), Some(Error::StillRecoverable));
    assert_eq!(s.floor.try_settle(&missing), Err(Ok(Error::NoPrice)));

    s.env.ledger().set_timestamp(expiry + DAY);
    s.floor.refund(&missing);
    s.oracle.set(&-1);
    s.floor.refund(&broken);
    assert_eq!(s.floor.policy(&missing).status, Status::Refunded);
    assert_eq!(s.token.balance(&s.worker), 10_000 * USD);
    assert_eq!(s.floor.vault().assets, 10_000 * USD);
    s.assert_solvent();
}

#[test]
fn paying_someone_attaches_a_floor_to_their_paycheck() {
    let s = setup();
    let employer = Address::generate(&s.env);
    let hired = Address::generate(&s.env);
    s.mint.mint(&employer, &(1_000 * USD));
    let expiry = NOW + 7 * DAY;
    let quote = s.floor.quote(&BRL, &(1_000 * USD), &rate(582), &expiry);
    let id = s.floor.pay(
        &employer,
        &hired,
        &BRL,
        &(1_000 * USD),
        &rate(582),
        &expiry,
        &quote.premium,
    );
    assert_eq!(s.token.balance(&employer), 0);
    assert_eq!(s.token.balance(&hired), 1_000 * USD - quote.premium);
    let owned = s.floor.policies_of(&hired, &0, &10);
    assert_eq!(owned.len(), 1);
    assert_eq!(owned.get(0).unwrap().id, id);
    assert_eq!(owned.get(0).unwrap().refund_to, hired);
    s.assert_solvent();
}

/// Wallets sign what a simulation saw, a few seconds before the transaction lands.
#[test]
fn what_the_payer_signs_does_not_change_with_time() {
    let s = setup();
    let week = NOW + 7 * DAY;
    let signed_at = |now: u64, attach_to_paycheck: bool| {
        s.env.ledger().set_timestamp(now);
        let args = (&s.worker, &s.lender, &BRL, 1_000 * USD, rate(582), 90 * USD);
        let (payer, other, currency, amount, floor_rate, limit) = args;
        let id = if attach_to_paycheck {
            s.floor
                .pay(payer, other, currency, &amount, &floor_rate, &week, &limit)
        } else {
            s.floor
                .buy(payer, other, currency, &amount, &floor_rate, &week, &limit)
        };
        let auths = s.env.auths();
        (auths, s.floor.policy(&id).premium)
    };
    for attach_to_paycheck in [false, true] {
        let (before, premium_before) = signed_at(NOW, attach_to_paycheck);
        let (after, premium_after) = signed_at(NOW + 60, attach_to_paycheck);
        assert_ne!(premium_before, premium_after);
        assert_eq!(before, after);
    }
    s.assert_solvent();
}

#[test]
fn rejects_bad_orders() {
    let s = setup();
    let week = NOW + 7 * DAY;
    let eur = symbol_short!("EUR");
    for (currency, dollars, cents, expiry, expected) in [
        (BRL, 1_000, 582, week, None),
        (eur, 1_000, 582, week, Some(Error::UnknownCurrency)),
        (BRL, 9, 582, week, Some(Error::InvalidAmount)),
        (BRL, 1_000, 601, week, Some(Error::InvalidFloorRate)),
        (BRL, 1_000, 539, week, Some(Error::InvalidFloorRate)),
        (BRL, 1_000, 582, week + 1, Some(Error::InvalidExpiry)),
        (BRL, 1_000, 582, NOW, Some(Error::InvalidExpiry)),
        (BRL, 1_000, 582, NOW + 91 * DAY, Some(Error::InvalidExpiry)),
        (BRL, 1_000, 582, WEEKEND, Some(Error::MarketClosed)),
        (BRL, 1_000, 582, REOPENING, Some(Error::MarketClosed)),
        (BRL, 1_000, 582, REOPENING + 2 * STEP, None),
    ] {
        assert_eq!(s.quote_error(currency, dollars, cents, expiry), expected);
    }
    s.oracle.set_age(&901);
    assert_eq!(
        s.quote_error(BRL, 1_000, 582, week),
        Some(Error::StalePrice)
    );
    s.env.ledger().set_timestamp(WEEKEND);
    assert_eq!(
        s.quote_error(BRL, 1_000, 582, week),
        Some(Error::MarketClosed)
    );
}

#[test]
fn limits_apply_per_currency_and_overall() {
    let s = setup();
    let week = NOW + 7 * DAY;
    s.buy(BRL, 45_000, 582, week);
    assert_eq!(
        s.quote_error(BRL, 10_000, 582, week),
        Some(Error::VaultFull)
    );
    assert_eq!(s.quote_error(MXN, 30_000, 582, week), None);
    assert_eq!(
        s.quote_error(MXN, 40_000, 582, week),
        Some(Error::VaultFull)
    );
}

#[test]
fn honours_the_buyers_price_limit_and_the_pause_switch() {
    let s = setup();
    let week = NOW + 7 * DAY;
    let quote = s.floor.quote(&BRL, &(1_000 * USD), &rate(582), &week);
    let buy = |limit: i128| {
        s.floor.try_buy(
            &s.worker,
            &s.worker,
            &BRL,
            &(1_000 * USD),
            &rate(582),
            &week,
            &limit,
        )
    };
    assert_eq!(buy(quote.premium - 1), Err(Ok(Error::PremiumTooHigh)));
    let id = buy(quote.premium).unwrap().unwrap();
    s.floor.set_paused(&true);
    assert_eq!(buy(i128::MAX), Err(Ok(Error::Paused)));

    // Paying out and withdrawing keep working while sales are paused.
    s.env.ledger().set_timestamp(week);
    s.floor.settle(&id);
    let shares = s.floor.position(&s.lender).shares;
    assert!(s.floor.withdraw(&s.lender, &shares, &0) > 0);
    s.assert_solvent();
}

#[test]
fn depositors_cannot_skim_premiums_or_dodge_losses() {
    let s = setup();
    let week = NOW + 7 * DAY;
    let id = s.buy(BRL, 20_000, 600, week);

    // Going in and straight out again never makes money.
    let visitor = Address::generate(&s.env);
    s.mint.mint(&visitor, &(5_000 * USD));
    let shares = s.floor.deposit(&visitor, &(5_000 * USD), &0);
    s.floor.withdraw(&visitor, &shares, &0);
    assert!(s.token.balance(&visitor) < 5_000 * USD);

    // Leaving just before a full loss gets no more than staying for it.
    let held = s.floor.position(&s.lender).shares;
    let early = s.floor.withdraw(&s.lender, &(held / 2), &0);
    s.env.ledger().set_timestamp(week);
    s.oracle.set(&price(300));
    s.floor.settle(&id);
    let late = s.floor.withdraw(&s.lender, &(held - held / 2), &0);
    assert!(early <= late + 1);
    s.assert_solvent();
}

#[test]
fn a_first_depositor_cannot_steal_from_the_second() {
    let s = setup();
    let shares = s.floor.position(&s.lender).shares;
    s.floor.withdraw(&s.lender, &(shares - 1), &0);
    // Tokens sent straight to the vault do not change the share price.
    s.mint.mint(&s.floor.address, &(1_000 * USD));
    let victim = Address::generate(&s.env);
    s.mint.mint(&victim, &(100 * USD));
    s.floor.deposit(&victim, &(100 * USD), &0);
    assert!(s.floor.position(&victim).withdrawable >= 100 * USD - 10);
}

#[test]
fn the_last_depositor_stays_until_open_floors_settle() {
    let s = setup();
    let week = NOW + 7 * DAY;
    let id = s.buy(BRL, 10_000, 582, week);
    let shares = s.floor.position(&s.lender).shares;
    assert_eq!(
        s.floor.try_withdraw(&s.lender, &shares, &0),
        Err(Ok(Error::InsufficientShares))
    );
    s.floor.withdraw(&s.lender, &(shares - 1_000 * USD), &0);
    s.env.ledger().set_timestamp(week);
    s.floor.settle(&id);

    let newcomer = Address::generate(&s.env);
    s.mint.mint(&newcomer, &(2 * USD));
    s.floor.deposit(&newcomer, &(2 * USD), &0);
    assert!(s.floor.position(&newcomer).withdrawable >= 2 * USD - USD / 1_000);
    s.floor.withdraw(&s.lender, &(1_000 * USD), &0);
    s.assert_solvent();
}

#[test]
fn lists_floors_newest_first_in_pages() {
    let s = setup();
    let week = NOW + 7 * DAY;
    for _ in 0..5 {
        s.buy(BRL, 100, 582, week);
    }
    let ids = |start: u32, limit: u32| -> std::vec::Vec<u64> {
        s.floor
            .policies_of(&s.worker, &start, &limit)
            .iter()
            .map(|policy| policy.id)
            .collect()
    };
    assert_eq!(ids(0, 2), [4, 3]);
    assert_eq!(ids(2, 20), [2, 1, 0]);
    assert!(ids(5, 20).is_empty());
}

#[test]
fn moving_money_needs_the_owners_signature() {
    let s = setup();
    let week = NOW + 7 * DAY;
    s.env.set_auths(&[]);
    let bought = s.floor.try_buy(
        &s.worker,
        &s.lender,
        &BRL,
        &(1_000 * USD),
        &rate(582),
        &week,
        &i128::MAX,
    );
    assert!(bought.is_err());
    assert!(s.floor.try_deposit(&s.worker, &USD, &0).is_err());
    assert!(s.floor.try_withdraw(&s.lender, &USD, &0).is_err());
    assert!(s.floor.try_set_paused(&true).is_err());
}

/// Random activity never leaves the vault unable to pay, and no payout exceeds what was locked.
#[test]
fn stays_solvent_under_random_activity() {
    for seed in 1..=10u64 {
        let s = setup();
        s.env.cost_estimate().budget().reset_unlimited();
        let mut state = seed;
        let mut random = |limit: u64| {
            state = state
                .wrapping_mul(6_364_136_223_846_793_005)
                .wrapping_add(1_442_695_040_888_963_407);
            (state >> 33) % limit
        };
        let mut now = NOW;
        let mut open = std::vec::Vec::new();
        let mut settled = 0;
        for _ in 0..60 {
            let cents = 450 + random(300) as i128;
            s.oracle.set(&price(cents));
            match random(5) {
                0 | 1 => {
                    let expiry = (now + 3_600 + random(5 * DAY)).next_multiple_of(STEP);
                    let currency = if random(2) == 0 { BRL } else { MXN };
                    let bought = s.floor.try_buy(
                        &s.worker,
                        &s.worker,
                        &currency,
                        &((10 + random(8_000) as i128) * USD),
                        &(rate(cents) * (905 + random(90) as i128) / 1_000),
                        &expiry,
                        &i128::MAX,
                    );
                    if let Ok(Ok(id)) = bought {
                        open.push(id);
                    }
                }
                2 => {
                    let amount = (1 + random(500) as i128) * USD;
                    let _ = s.floor.try_deposit(&s.worker, &amount, &0);
                }
                3 => {
                    let owner = if random(2) == 0 { &s.lender } else { &s.worker };
                    let held = s.floor.position(owner).shares;
                    let shares = held * random(101) as i128 / 100;
                    let _ = s.floor.try_withdraw(owner, &shares, &0);
                }
                _ => {
                    now += random(DAY);
                    s.env.ledger().set_timestamp(now);
                    open.retain(|id| match s.floor.try_settle(id) {
                        Ok(Ok(paid)) => {
                            assert!(paid <= s.floor.policy(id).max_payout);
                            settled += 1;
                            false
                        }
                        _ => true,
                    });
                }
            }
            s.assert_solvent();
        }
        s.env.ledger().set_timestamp(now + 10 * DAY);
        for id in &open {
            s.floor.settle(id);
            settled += 1;
        }
        assert!(settled > 0);
        assert_eq!(s.floor.vault().locked, 0);
        s.assert_solvent();
    }
}
