//! Floor: fully collateralised currency floors for people paid in dollars who spend local currency.
//!
//! A floor pays the difference in dollars if the exchange rate is below the chosen rate on payday.
//! The most it can pay is locked in the vault when it is sold, so the vault can always pay. See
//! `docs/INTERFACE.md` for units and formulas.
#![no_std]

mod events;
mod math;
mod oracle;
mod storage;
mod types;

use soroban_sdk::{contract, contractimpl, token::TokenClient, Address, Env, Map, Symbol, Vec};

pub use types::{Config, CurrencyConfig, Error, Policy, Position, Quote, Status, Vault};

const BPS: i128 = 10_000;
/// One whole unit at 7 decimals, for both token amounts and floor rates.
const UNIT: i128 = 10_000_000;
/// Keeps dust floors from filling up someone's list.
const MIN_AMOUNT: i128 = 10 * UNIT;
const MIN_DEPOSIT: i128 = UNIT;
/// Limits the vault and each floor. With `MAX_FLOOR_RATE` and the oracle's own limit, it keeps the
/// maths well inside i128.
const MAX_AMOUNT: i128 = 10_000_000 * UNIT;
/// What a 1 USD deposit into an empty vault gets. Fewer shares than this price deposits too coarsely.
const MIN_SHARES: i128 = 1_000 * UNIT;
const MAX_FLOOR_RATE: i128 = 1_000_000 * UNIT;
const MAX_PAGE: u32 = 20;
const DAY: u64 = 86_400;

#[contract]
pub struct Floor;

/// What a buyer asks for.
struct Order {
    currency: Symbol,
    amount: i128,
    floor_rate: i128,
    expiry: u64,
}

#[contractimpl]
impl Floor {
    pub fn __constructor(
        env: Env,
        admin: Address,
        config: Config,
        currencies: Map<Symbol, CurrencyConfig>,
    ) -> Result<(), Error> {
        let bps = 1..=BPS as u32;
        let valid = bps.contains(&config.cap_bps)
            && bps.contains(&config.min_strike_bps)
            && bps.contains(&config.max_utilisation_bps)
            && config.min_tenor > 0
            && config.min_tenor <= config.max_tenor
            && config.max_tenor <= 90 * DAY
            && config.grace <= 30 * DAY
            && config.year_secs > 0
            && oracle::OracleClient::new(&env, &config.oracle).decimals() == oracle::DECIMALS
            && TokenClient::new(&env, &config.token).decimals() == 7;
        if !valid {
            return Err(Error::InvalidConfig);
        }
        for (_, currency) in currencies.iter() {
            check_currency(&currency)?;
        }
        storage::set_admin(&env, &admin);
        storage::set_config(&env, &config);
        storage::set_currencies(&env, &currencies);
        storage::set_vault(
            &env,
            &Vault {
                assets: 0,
                locked: 0,
                shares: 0,
                paused: false,
                policies: 0,
            },
        );
        Ok(())
    }

    /// The price of a floor right now. Fails for the same reasons `buy` would.
    pub fn quote(
        env: Env,
        currency: Symbol,
        amount: i128,
        floor_rate: i128,
        expiry: u64,
    ) -> Result<Quote, Error> {
        let order = Order {
            currency,
            amount,
            floor_rate,
            expiry,
        };
        price_order(&env, &order)
    }

    /// Buy a floor for `beneficiary`. The payer pays the premium and gets any refund.
    ///
    /// The vault takes `max_premium`, or the maximum payout if that is lower, and returns what is
    /// left at once. The premium changes every second, so the payer could not sign for it exactly.
    #[allow(clippy::too_many_arguments)]
    pub fn buy(
        env: Env,
        payer: Address,
        beneficiary: Address,
        currency: Symbol,
        amount: i128,
        floor_rate: i128,
        expiry: u64,
        max_premium: i128,
    ) -> Result<u64, Error> {
        payer.require_auth();
        let order = Order {
            currency,
            amount,
            floor_rate,
            expiry,
        };
        let policy = open(&env, &beneficiary, &payer, order, max_premium)?;
        collect(
            &env,
            &payer,
            max_premium.min(policy.max_payout),
            policy.premium,
            &payer,
        );
        Ok(policy.id)
    }

    /// Send a paycheck with a floor attached. The worker gets `amount` less the premium now, and a
    /// floor on the whole amount.
    #[allow(clippy::too_many_arguments)]
    pub fn pay(
        env: Env,
        payer: Address,
        worker: Address,
        currency: Symbol,
        amount: i128,
        floor_rate: i128,
        expiry: u64,
        max_premium: i128,
    ) -> Result<u64, Error> {
        payer.require_auth();
        let order = Order {
            currency,
            amount,
            floor_rate,
            expiry,
        };
        let policy = open(&env, &worker, &worker, order, max_premium)?;
        collect(&env, &payer, amount, policy.premium, &worker);
        Ok(policy.id)
    }

    /// Record the settlement price for a payday. Anyone can call it, and the first record is final.
    pub fn fix(env: Env, currency: Symbol, expiry: u64) -> Result<i128, Error> {
        if !storage::currencies(&env).contains_key(currency.clone()) {
            return Err(Error::UnknownCurrency);
        }
        record_fixing(&env, &currency, expiry)
    }

    /// Pay out an expired floor. Anyone can call it; the money always goes to the beneficiary.
    pub fn settle(env: Env, id: u64) -> Result<i128, Error> {
        let mut policy = open_policy(&env, id)?;
        let fixing = record_fixing(&env, &policy.currency, policy.expiry)?;
        policy.payout = math::payout(policy.amount, policy.floor_rate, fixing, policy.max_payout);
        policy.status = Status::Settled;
        close(&env, &policy, policy.payout);
        if policy.payout > 0 {
            token(&env).transfer(
                &env.current_contract_address(),
                &policy.beneficiary,
                &policy.payout,
            );
        }
        events::Settled {
            beneficiary: policy.beneficiary,
            id,
            payout: policy.payout,
        }
        .publish(&env);
        Ok(policy.payout)
    }

    /// Return the premium of an expired floor that can no longer be settled, because the oracle has
    /// no price for its payday.
    pub fn refund(env: Env, id: u64) -> Result<i128, Error> {
        let mut policy = open_policy(&env, id)?;
        if env.ledger().timestamp() < policy.expiry + storage::config(&env).grace
            || record_fixing(&env, &policy.currency, policy.expiry).is_ok()
        {
            return Err(Error::StillRecoverable);
        }
        policy.status = Status::Refunded;
        close(&env, &policy, policy.premium);
        token(&env).transfer(
            &env.current_contract_address(),
            &policy.refund_to,
            &policy.premium,
        );
        events::Refunded {
            refund_to: policy.refund_to,
            id,
            premium: policy.premium,
        }
        .publish(&env);
        Ok(policy.premium)
    }

    /// Add to the vault. Priced as if no open floor pays out, so a deposit cannot dilute others.
    pub fn deposit(
        env: Env,
        owner: Address,
        amount: i128,
        min_shares: i128,
    ) -> Result<i128, Error> {
        owner.require_auth();
        let mut vault = storage::vault(&env);
        if amount < MIN_DEPOSIT || vault.assets.saturating_add(amount) > MAX_AMOUNT {
            return Err(Error::InvalidAmount);
        }
        let shares = math::shares_for_deposit(amount, vault.assets, vault.shares);
        if shares <= 0 || shares < min_shares {
            return Err(Error::Slippage);
        }
        vault.assets += amount;
        vault.shares += shares;
        storage::set_vault(&env, &vault);
        storage::set_shares(&env, &owner, storage::shares(&env, &owner) + shares);
        token(&env).transfer(&owner, env.current_contract_address(), &amount);
        events::Deposited {
            owner,
            amount,
            shares,
        }
        .publish(&env);
        Ok(shares)
    }

    /// Take money out. Priced as if every open floor pays its maximum, so nobody can leave ahead of
    /// a loss and the vault can still pay every floor.
    pub fn withdraw(
        env: Env,
        owner: Address,
        shares: i128,
        min_amount: i128,
    ) -> Result<i128, Error> {
        owner.require_auth();
        let held = storage::shares(&env, &owner);
        if shares <= 0 || shares > held {
            return Err(Error::InsufficientShares);
        }
        let mut vault = storage::vault(&env);
        // Someone has to own what open floors release, or the next deposit would be mispriced.
        if vault.locked > 0 && vault.shares - shares < MIN_SHARES {
            return Err(Error::InsufficientShares);
        }
        let amount = math::assets_for_shares(shares, vault.assets - vault.locked, vault.shares);
        if amount <= 0 || amount < min_amount {
            return Err(Error::Slippage);
        }
        vault.assets -= amount;
        vault.shares -= shares;
        storage::set_vault(&env, &vault);
        storage::set_shares(&env, &owner, held - shares);
        token(&env).transfer(&env.current_contract_address(), &owner, &amount);
        events::Withdrawn {
            owner,
            amount,
            shares,
        }
        .publish(&env);
        Ok(amount)
    }

    pub fn config(env: Env) -> Config {
        storage::config(&env)
    }

    pub fn currencies(env: Env) -> Map<Symbol, CurrencyConfig> {
        storage::currencies(&env)
    }

    pub fn vault(env: Env) -> Vault {
        storage::vault(&env)
    }

    pub fn position(env: Env, owner: Address) -> Position {
        let vault = storage::vault(&env);
        let shares = storage::shares(&env, &owner);
        Position {
            shares,
            withdrawable: math::assets_for_shares(
                shares,
                vault.assets - vault.locked,
                vault.shares,
            ),
            best_case: math::assets_for_shares(shares, vault.assets, vault.shares),
        }
    }

    pub fn policy(env: Env, id: u64) -> Result<Policy, Error> {
        storage::policy(&env, id)
    }

    /// A page of floors that pay `beneficiary`, newest first.
    pub fn policies_of(env: Env, beneficiary: Address, start: u32, limit: u32) -> Vec<Policy> {
        let mut page = Vec::new(&env);
        let end = storage::owned_count(&env, &beneficiary).saturating_sub(start);
        for index in (end.saturating_sub(limit.min(MAX_PAGE))..end).rev() {
            let policy = storage::owned(&env, &beneficiary, index)
                .and_then(|id| storage::policy(&env, id).ok());
            if let Some(policy) = policy {
                page.push_back(policy);
            }
        }
        page
    }

    pub fn fixing(env: Env, currency: Symbol, expiry: u64) -> Option<i128> {
        storage::fixing(&env, &currency, expiry)
    }

    /// Stop or resume sales. Settlement, refunds and withdrawals always stay open.
    pub fn set_paused(env: Env, paused: bool) {
        storage::admin(&env).require_auth();
        let mut vault = storage::vault(&env);
        vault.paused = paused;
        storage::set_vault(&env, &vault);
    }

    /// Change the pricing of future floors. Floors already sold keep their terms.
    pub fn set_currency(env: Env, currency: Symbol, config: CurrencyConfig) -> Result<(), Error> {
        storage::admin(&env).require_auth();
        check_currency(&config)?;
        let mut currencies = storage::currencies(&env);
        currencies.set(currency, config);
        storage::set_currencies(&env, &currencies);
        Ok(())
    }
}

fn check_currency(config: &CurrencyConfig) -> Result<(), Error> {
    if (1..=50_000).contains(&config.vol_bps) && (1..=BPS as u32).contains(&config.max_locked_bps) {
        Ok(())
    } else {
        Err(Error::InvalidConfig)
    }
}

fn token(env: &Env) -> TokenClient<'_> {
    TokenClient::new(env, &storage::config(env).token)
}

fn price_order(env: &Env, order: &Order) -> Result<Quote, Error> {
    let config = storage::config(env);
    let vault = storage::vault(env);
    if vault.paused {
        return Err(Error::Paused);
    }
    if !(MIN_AMOUNT..=MAX_AMOUNT).contains(&order.amount) {
        return Err(Error::InvalidAmount);
    }
    if !(1..=MAX_FLOOR_RATE).contains(&order.floor_rate) {
        return Err(Error::InvalidFloorRate);
    }
    let currency = storage::currencies(env)
        .get(order.currency.clone())
        .ok_or(Error::UnknownCurrency)?;

    let now = env.ledger().timestamp();
    let tenor = order.expiry.saturating_sub(now);
    let resolution = u64::from(oracle::OracleClient::new(env, &config.oracle).resolution());
    if tenor < config.min_tenor
        || tenor > config.max_tenor
        || !order.expiry.is_multiple_of(resolution)
    {
        return Err(Error::InvalidExpiry);
    }
    let first_fixing_price = order.expiry - oracle::fixing_window(resolution);
    let needs_open_market = [now, first_fixing_price, order.expiry];
    if config.market_hours && needs_open_market.into_iter().any(math::market_closed) {
        return Err(Error::MarketClosed);
    }

    let price = oracle::fresh_price(env, &config.oracle, &order.currency, config.max_price_age)?;
    let moneyness = math::moneyness(order.floor_rate, price);
    let lowest = i128::from(config.min_strike_bps) * math::SCALE / BPS;
    if !(lowest..=math::SCALE).contains(&moneyness) {
        return Err(Error::InvalidFloorRate);
    }

    let max_payout = order.amount * i128::from(config.cap_bps) / BPS;
    let locked = vault.locked + max_payout;
    let locked_in_currency = storage::locked(env, &order.currency) + max_payout;
    let limit = |bps: u32| vault.assets * i128::from(bps) / BPS;
    if locked > limit(config.max_utilisation_bps)
        || locked_in_currency > limit(currency.max_locked_bps)
    {
        return Err(Error::VaultFull);
    }

    let rate = math::premium_rate(
        moneyness,
        currency.vol_bps,
        config.cap_bps,
        tenor,
        config.year_secs,
        locked,
        vault.assets,
    );
    Ok(Quote {
        price,
        spot_rate: math::spot_rate(price),
        premium: math::apply_rate(order.amount, rate).min(max_payout),
        max_payout,
    })
}

/// Take `gross` from the payer, keep the premium and pass on the rest.
///
/// The payer signs for the transfer into the vault, so `gross` must not depend on the current time.
fn collect(env: &Env, payer: &Address, gross: i128, premium: i128, rest_to: &Address) {
    let token = token(env);
    let vault = env.current_contract_address();
    token.transfer(payer, &vault, &gross);
    if gross > premium {
        token.transfer(&vault, rest_to, &(gross - premium));
    }
}

/// Price and record a floor. The caller collects the premium.
fn open(
    env: &Env,
    beneficiary: &Address,
    refund_to: &Address,
    order: Order,
    max_premium: i128,
) -> Result<Policy, Error> {
    let quote = price_order(env, &order)?;
    if quote.premium > max_premium {
        return Err(Error::PremiumTooHigh);
    }
    let mut vault = storage::vault(env);
    let id = vault.policies;
    vault.policies += 1;
    vault.assets += quote.premium;
    vault.locked += quote.max_payout;
    storage::set_vault(env, &vault);
    let locked = storage::locked(env, &order.currency) + quote.max_payout;
    storage::set_locked(env, &order.currency, locked);
    let policy = Policy {
        id,
        beneficiary: beneficiary.clone(),
        refund_to: refund_to.clone(),
        currency: order.currency.clone(),
        amount: order.amount,
        floor_rate: order.floor_rate,
        premium: quote.premium,
        max_payout: quote.max_payout,
        bought_at: env.ledger().timestamp(),
        expiry: order.expiry,
        status: Status::Open,
        payout: 0,
    };
    storage::add_policy(env, &policy);
    events::Bought {
        beneficiary: beneficiary.clone(),
        currency: order.currency,
        id,
        amount: order.amount,
        floor_rate: order.floor_rate,
        premium: quote.premium,
        max_payout: quote.max_payout,
        expiry: order.expiry,
    }
    .publish(env);
    Ok(policy)
}

/// An open floor whose payday has passed.
fn open_policy(env: &Env, id: u64) -> Result<Policy, Error> {
    let policy = storage::policy(env, id)?;
    if policy.status != Status::Open {
        return Err(Error::NotOpen);
    }
    if env.ledger().timestamp() < policy.expiry {
        return Err(Error::NotExpired);
    }
    Ok(policy)
}

/// Save a closed floor, unlock its maximum payout and take what it paid out of the vault.
fn close(env: &Env, policy: &Policy, paid: i128) {
    let mut vault = storage::vault(env);
    vault.locked -= policy.max_payout;
    vault.assets -= paid;
    storage::set_vault(env, &vault);
    let locked = storage::locked(env, &policy.currency) - policy.max_payout;
    storage::set_locked(env, &policy.currency, locked);
    storage::set_policy(env, policy);
}

/// The recorded settlement price for a payday, reading it from the oracle the first time.
fn record_fixing(env: &Env, currency: &Symbol, expiry: u64) -> Result<i128, Error> {
    if let Some(price) = storage::fixing(env, currency, expiry) {
        return Ok(price);
    }
    if env.ledger().timestamp() < expiry {
        return Err(Error::NotExpired);
    }
    let price = oracle::fixing(env, &storage::config(env).oracle, currency, expiry)?;
    storage::set_fixing(env, currency, expiry, price);
    events::Fixed {
        currency: currency.clone(),
        expiry,
        price,
    }
    .publish(env);
    Ok(price)
}

#[cfg(test)]
mod test;
