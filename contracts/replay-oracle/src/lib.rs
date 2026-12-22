//! A SEP-40 shaped price feed that replays a fixed series of past exchange rates on a loop.
//!
//! It exists so that a floor can be bought and settled within minutes in a demo. It has no admin and
//! no way to change a price after deployment. Every future price is public, so it must never back a
//! vault that holds anything of value.
#![no_std]

use soroban_sdk::{
    contract, contracterror, contractimpl, contracttype, panic_with_error, Address, Env, Map,
    Symbol, Vec,
};

/// Prices use 14 decimals, like Reflector.
const DECIMALS: u32 = 14;
const DAY_IN_LEDGERS: u32 = 17_280;
const TTL_EXTEND_TO: u32 = 90 * DAY_IN_LEDGERS;
const TTL_THRESHOLD: u32 = 60 * DAY_IN_LEDGERS;

#[contracttype]
#[derive(Clone, Debug, Eq, PartialEq)]
pub enum Asset {
    Stellar(Address),
    Other(Symbol),
}

#[contracttype]
#[derive(Clone, Debug, Eq, PartialEq)]
pub struct PriceData {
    pub price: i128,
    pub timestamp: u64,
}

#[contracttype]
enum DataKey {
    Start,
    Step,
    Series,
}

#[contracterror]
#[derive(Copy, Clone, Debug, Eq, PartialEq)]
#[repr(u32)]
pub enum Error {
    /// The step is zero, there is no series, or a series is empty.
    InvalidSeries = 1,
    /// A series holds a price that is zero or negative.
    InvalidPrice = 2,
}

#[contract]
pub struct ReplayOracle;

#[contractimpl]
impl ReplayOracle {
    /// `series` maps a currency to its past prices in USD per unit. Each price lasts `step` seconds.
    pub fn __constructor(env: Env, start: u64, step: u32, series: Map<Symbol, Vec<i128>>) {
        if step == 0 || series.is_empty() {
            panic_with_error!(&env, Error::InvalidSeries);
        }
        for (_, prices) in series.iter() {
            if prices.is_empty() {
                panic_with_error!(&env, Error::InvalidSeries);
            }
            if prices.iter().any(|price| price <= 0) {
                panic_with_error!(&env, Error::InvalidPrice);
            }
        }
        let storage = env.storage().instance();
        storage.set(&DataKey::Start, &(start - start % u64::from(step)));
        storage.set(&DataKey::Step, &step);
        storage.set(&DataKey::Series, &series);
    }

    /// The replayed price at `timestamp`, or `None` before the replay starts or in the future.
    pub fn price(env: Env, asset: Asset, timestamp: u64) -> Option<PriceData> {
        extend_ttl(&env);
        price_at(&env, &asset, timestamp)
    }

    pub fn lastprice(env: Env, asset: Asset) -> Option<PriceData> {
        extend_ttl(&env);
        price_at(&env, &asset, env.ledger().timestamp())
    }

    pub fn assets(env: Env) -> Vec<Asset> {
        let mut assets = Vec::new(&env);
        for currency in series(&env).keys().iter() {
            assets.push_back(Asset::Other(currency));
        }
        assets
    }

    pub fn decimals(_env: Env) -> u32 {
        DECIMALS
    }

    pub fn resolution(env: Env) -> u32 {
        env.storage().instance().get(&DataKey::Step).unwrap()
    }

    pub fn last_timestamp(env: Env) -> u64 {
        let now = env.ledger().timestamp();
        now - now % u64::from(Self::resolution(env))
    }

    /// When the first loop began.
    pub fn start(env: Env) -> u64 {
        env.storage().instance().get(&DataKey::Start).unwrap()
    }

    /// The whole loop for one currency, so an app can show what is being replayed.
    pub fn series(env: Env, currency: Symbol) -> Option<Vec<i128>> {
        series(&env).get(currency)
    }
}

fn series(env: &Env) -> Map<Symbol, Vec<i128>> {
    env.storage().instance().get(&DataKey::Series).unwrap()
}

fn price_at(env: &Env, asset: &Asset, timestamp: u64) -> Option<PriceData> {
    let Asset::Other(currency) = asset else {
        return None;
    };
    let start: u64 = env.storage().instance().get(&DataKey::Start).unwrap();
    let step: u32 = env.storage().instance().get(&DataKey::Step).unwrap();
    let step = u64::from(step);
    if timestamp < start || timestamp > env.ledger().timestamp() {
        return None;
    }
    let prices = series(env).get(currency.clone())?;
    let index = ((timestamp - start) / step) % u64::from(prices.len());
    Some(PriceData {
        price: prices.get(index as u32)?,
        timestamp: timestamp - timestamp % step,
    })
}

fn extend_ttl(env: &Env) {
    env.storage()
        .instance()
        .extend_ttl(TTL_THRESHOLD, TTL_EXTEND_TO);
}

#[cfg(test)]
mod test;
