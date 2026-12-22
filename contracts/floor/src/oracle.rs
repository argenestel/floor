//! The parts of a SEP-40 price feed that a vault reads.

use soroban_sdk::{contractclient, contracttype, Address, Env, Symbol};

use crate::types::Error;

/// Settlement averages this many consecutive prices, the last one at expiry.
const FIXING_PRICES: u64 = 3;
pub const DECIMALS: u32 = 14;
/// Far above any real currency. Bounds the maths, so a faulty feed cannot overflow it.
const MAX_PRICE: i128 = 1_000_000_000_000_000_000;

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

#[allow(dead_code)]
#[contractclient(name = "OracleClient")]
pub trait Oracle {
    fn price(env: Env, asset: Asset, timestamp: u64) -> Option<PriceData>;
    fn lastprice(env: Env, asset: Asset) -> Option<PriceData>;
    fn decimals(env: Env) -> u32;
    fn resolution(env: Env) -> u32;
}

/// The latest price, if it is no older than `max_age`.
pub fn fresh_price(
    env: &Env,
    oracle: &Address,
    currency: &Symbol,
    max_age: u64,
) -> Result<i128, Error> {
    let latest = OracleClient::new(env, oracle)
        .lastprice(&Asset::Other(currency.clone()))
        .ok_or(Error::NoPrice)?;
    if latest.timestamp.saturating_add(max_age) < env.ledger().timestamp() {
        return Err(Error::StalePrice);
    }
    checked(latest.price)
}

/// The time between the first and last prices of a fixing.
pub fn fixing_window(resolution: u64) -> u64 {
    (FIXING_PRICES - 1) * resolution
}

/// The mean of the last prices up to `expiry`. Every one must exist at its exact time.
///
/// A feed that fails outright counts as having no price, so floors can still be refunded.
pub fn fixing(env: &Env, oracle: &Address, currency: &Symbol, expiry: u64) -> Result<i128, Error> {
    let client = OracleClient::new(env, oracle);
    let resolution = match client.try_resolution() {
        Ok(Ok(resolution)) => u64::from(resolution),
        _ => return Err(Error::NoPrice),
    };
    let asset = Asset::Other(currency.clone());
    let mut sum = 0;
    for step in 0..FIXING_PRICES {
        let at = expiry.saturating_sub(step * resolution);
        let Ok(Ok(Some(print))) = client.try_price(&asset, &at) else {
            return Err(Error::NoPrice);
        };
        if print.timestamp != at {
            return Err(Error::NoPrice);
        }
        sum += checked(print.price)?;
    }
    Ok(sum / i128::from(FIXING_PRICES))
}

fn checked(price: i128) -> Result<i128, Error> {
    if price > 0 && price <= MAX_PRICE {
        Ok(price)
    } else {
        Err(Error::NoPrice)
    }
}
