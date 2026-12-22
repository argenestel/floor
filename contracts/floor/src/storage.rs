//! Every storage key and its lifetime.
//!
//! Users pay rent only for their own entries: a floor for its term, a deposit for a month. Keeping
//! the contract itself alive costs far more, so that is the operator's job (`scripts/extend.mjs`).
//! Persistent entries are archived, never deleted, when their lifetime runs out. An archived floor
//! must be restored before it can be read, so it can never be mistaken for a missing one.

use soroban_sdk::{contracttype, Address, Env, IntoVal, Map, Symbol, TryFromVal, Val};

use crate::types::{Config, CurrencyConfig, Error, Policy, Vault};

const SECONDS_PER_LEDGER: u64 = 5;
const DAY_IN_LEDGERS: u32 = 17_280;
const DEPOSIT_LIFETIME: u32 = 30 * DAY_IN_LEDGERS;
/// How long a floor stays readable after payday without being restored.
const AFTER_PAYDAY: u32 = 7 * DAY_IN_LEDGERS;

#[contracttype]
enum Key {
    Admin,
    Config,
    Currencies,
    Vault,
    /// Locked by open floors in one currency.
    Locked(Symbol),
    Shares(Address),
    Policy(u64),
    OwnedCount(Address),
    Owned(Address, u32),
    Fixing(Symbol, u64),
}

pub fn set_admin(env: &Env, admin: &Address) {
    env.storage().instance().set(&Key::Admin, admin);
}

pub fn admin(env: &Env) -> Address {
    env.storage().instance().get(&Key::Admin).unwrap()
}

pub fn set_config(env: &Env, config: &Config) {
    env.storage().instance().set(&Key::Config, config);
}

pub fn config(env: &Env) -> Config {
    env.storage().instance().get(&Key::Config).unwrap()
}

pub fn set_currencies(env: &Env, currencies: &Map<Symbol, CurrencyConfig>) {
    env.storage().instance().set(&Key::Currencies, currencies);
}

pub fn currencies(env: &Env) -> Map<Symbol, CurrencyConfig> {
    env.storage().instance().get(&Key::Currencies).unwrap()
}

pub fn set_vault(env: &Env, vault: &Vault) {
    env.storage().instance().set(&Key::Vault, vault);
}

pub fn vault(env: &Env) -> Vault {
    env.storage().instance().get(&Key::Vault).unwrap()
}

pub fn set_locked(env: &Env, currency: &Symbol, locked: i128) {
    env.storage()
        .instance()
        .set(&Key::Locked(currency.clone()), &locked);
}

pub fn locked(env: &Env, currency: &Symbol) -> i128 {
    env.storage()
        .instance()
        .get(&Key::Locked(currency.clone()))
        .unwrap_or(0)
}

pub fn set_shares(env: &Env, owner: &Address, shares: i128) {
    let key = Key::Shares(owner.clone());
    set(env, &key, &shares);
    keep(env, &key, DEPOSIT_LIFETIME);
}

pub fn shares(env: &Env, owner: &Address) -> i128 {
    get(env, &Key::Shares(owner.clone())).unwrap_or(0)
}

pub fn set_policy(env: &Env, policy: &Policy) {
    set(env, &Key::Policy(policy.id), policy);
}

/// Record a new floor and keep it, and its place in the owner's list, until after payday.
pub fn add_policy(env: &Env, policy: &Policy) {
    let owner = &policy.beneficiary;
    let count = owned_count(env, owner);
    set_policy(env, policy);
    set(env, &Key::Owned(owner.clone(), count), &policy.id);
    set(env, &Key::OwnedCount(owner.clone()), &(count + 1));

    let term = (policy.expiry - policy.bought_at) / SECONDS_PER_LEDGER;
    let ledgers = term as u32 + AFTER_PAYDAY;
    for key in [
        Key::Policy(policy.id),
        Key::Owned(owner.clone(), count),
        Key::OwnedCount(owner.clone()),
    ] {
        keep(env, &key, ledgers);
    }
}

pub fn policy(env: &Env, id: u64) -> Result<Policy, Error> {
    get(env, &Key::Policy(id)).ok_or(Error::NotFound)
}

pub fn owned_count(env: &Env, owner: &Address) -> u32 {
    get(env, &Key::OwnedCount(owner.clone())).unwrap_or(0)
}

pub fn owned(env: &Env, owner: &Address, index: u32) -> Option<u64> {
    get(env, &Key::Owned(owner.clone(), index))
}

pub fn set_fixing(env: &Env, currency: &Symbol, expiry: u64, price: i128) {
    set(env, &Key::Fixing(currency.clone(), expiry), &price);
}

pub fn fixing(env: &Env, currency: &Symbol, expiry: u64) -> Option<i128> {
    get(env, &Key::Fixing(currency.clone(), expiry))
}

fn set<V: IntoVal<Env, Val>>(env: &Env, key: &Key, value: &V) {
    env.storage().persistent().set(key, value);
}

fn keep(env: &Env, key: &Key, ledgers: u32) {
    env.storage().persistent().extend_ttl(key, ledgers, ledgers);
}

fn get<V: TryFromVal<Env, Val>>(env: &Env, key: &Key) -> Option<V> {
    env.storage().persistent().get(key)
}
