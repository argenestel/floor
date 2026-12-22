//! Test money only. Anyone can mint 5,000 tUSD per faucet call.
#![no_std]

use soroban_sdk::{
    contract, contracterror, contractevent, contractimpl, contracttype, panic_with_error,
    token::TokenInterface, Address, Env, MuxedAddress, String,
};

const FAUCET: i128 = 5_000 * 10_000_000;
const DAY_IN_LEDGERS: u32 = 17_280;
const TTL_THRESHOLD: u32 = 60 * DAY_IN_LEDGERS;
const TTL_EXTEND_TO: u32 = 90 * DAY_IN_LEDGERS;

#[contracterror]
#[derive(Copy, Clone, Debug, Eq, PartialEq)]
#[repr(u32)]
pub enum Error {
    NegativeAmount = 1,
    InsufficientBalance = 2,
    InsufficientAllowance = 3,
    InvalidExpiration = 4,
    Overflow = 5,
}

#[contracttype]
enum DataKey {
    Balance(Address),
    Allowance(Address, Address),
}

#[contractevent(data_format = "single-value")]
pub struct Mint {
    #[topic]
    pub to: Address,
    pub amount: i128,
}

#[contractevent(data_format = "single-value")]
pub struct Burn {
    #[topic]
    pub from: Address,
    pub amount: i128,
}

#[contractevent(data_format = "vec")]
pub struct Approve {
    #[topic]
    pub from: Address,
    #[topic]
    pub spender: Address,
    pub amount: i128,
    pub live_until_ledger: u32,
}

#[contractevent]
pub struct Transfer {
    #[topic]
    pub from: Address,
    #[topic]
    pub to: Address,
    pub amount: i128,
    pub to_muxed_id: Option<u64>,
}

#[contractevent(topics = ["transfer"], data_format = "single-value")]
pub struct TransferWithAmountOnly {
    #[topic]
    pub from: Address,
    #[topic]
    pub to: Address,
    pub amount: i128,
}

#[contract]
pub struct TestDollar;

#[contractimpl]
impl TestDollar {
    pub fn faucet(env: Env, to: Address) {
        credit(&env, &to, FAUCET);
        Mint { to, amount: FAUCET }.publish(&env);
    }
}

#[contractimpl]
impl TokenInterface for TestDollar {
    fn allowance(env: Env, from: Address, spender: Address) -> i128 {
        read_allowance(&env, &DataKey::Allowance(from, spender)).0
    }

    fn approve(env: Env, from: Address, spender: Address, amount: i128, live_until_ledger: u32) {
        from.require_auth();
        check_amount(&env, amount);
        let key = DataKey::Allowance(from.clone(), spender.clone());
        write_allowance(&env, &key, amount, live_until_ledger);
        Approve {
            from,
            spender,
            amount,
            live_until_ledger,
        }
        .publish(&env);
    }

    fn balance(env: Env, id: Address) -> i128 {
        read_balance(&env, &DataKey::Balance(id))
    }

    fn transfer(env: Env, from: Address, to: MuxedAddress, amount: i128) {
        from.require_auth();
        debit(&env, &from, amount);
        credit(&env, &to.address(), amount);
        Transfer {
            from,
            to: to.address(),
            amount,
            to_muxed_id: to.id(),
        }
        .publish(&env);
    }

    fn transfer_from(env: Env, spender: Address, from: Address, to: Address, amount: i128) {
        spend_allowance(&env, spender, &from, amount);
        debit(&env, &from, amount);
        credit(&env, &to, amount);
        TransferWithAmountOnly { from, to, amount }.publish(&env);
    }

    fn burn(env: Env, from: Address, amount: i128) {
        from.require_auth();
        debit(&env, &from, amount);
        Burn { from, amount }.publish(&env);
    }

    fn burn_from(env: Env, spender: Address, from: Address, amount: i128) {
        spend_allowance(&env, spender, &from, amount);
        debit(&env, &from, amount);
        Burn { from, amount }.publish(&env);
    }

    fn decimals(_env: Env) -> u32 {
        7
    }

    fn name(env: Env) -> String {
        String::from_str(&env, "Floor Test Dollar")
    }

    fn symbol(env: Env) -> String {
        String::from_str(&env, "tUSD")
    }
}

fn extend_ttl(env: &Env) {
    env.storage()
        .instance()
        .extend_ttl(TTL_THRESHOLD, TTL_EXTEND_TO);
}

fn check_amount(env: &Env, amount: i128) {
    if amount < 0 {
        panic_with_error!(env, Error::NegativeAmount);
    }
}

fn read_balance(env: &Env, key: &DataKey) -> i128 {
    extend_ttl(env);
    let balances = env.storage().persistent();
    if let Some(balance) = balances.get(key) {
        balances.extend_ttl(key, TTL_THRESHOLD, TTL_EXTEND_TO);
        balance
    } else {
        0
    }
}

fn credit(env: &Env, to: &Address, amount: i128) {
    let key = DataKey::Balance(to.clone());
    let balance = read_balance(env, &key)
        .checked_add(amount)
        .unwrap_or_else(|| panic_with_error!(env, Error::Overflow));
    let balances = env.storage().persistent();
    balances.set(&key, &balance);
    balances.extend_ttl(&key, TTL_THRESHOLD, TTL_EXTEND_TO);
}

fn debit(env: &Env, from: &Address, amount: i128) {
    check_amount(env, amount);
    let key = DataKey::Balance(from.clone());
    let balance = read_balance(env, &key);
    if balance < amount {
        panic_with_error!(env, Error::InsufficientBalance);
    }
    if balance == amount {
        env.storage().persistent().remove(&key);
    } else {
        env.storage().persistent().set(&key, &(balance - amount));
    }
}

// Temporary storage can outlive a short approval because of the network minimum TTL.
fn read_allowance(env: &Env, key: &DataKey) -> (i128, u32) {
    extend_ttl(env);
    let entry: (i128, u32) = env.storage().temporary().get(key).unwrap_or_default();
    if entry.1 < env.ledger().sequence() {
        (0, 0)
    } else {
        entry
    }
}

fn write_allowance(env: &Env, key: &DataKey, amount: i128, until: u32) {
    extend_ttl(env);
    let allowances = env.storage().temporary();
    if amount == 0 {
        allowances.remove(key);
        return;
    }
    let now = env.ledger().sequence();
    if until < now || until - now > env.storage().max_ttl() {
        panic_with_error!(env, Error::InvalidExpiration);
    }
    allowances.set(key, &(amount, until));
    let ttl = until - now;
    allowances.extend_ttl(key, ttl, ttl);
}

fn spend_allowance(env: &Env, spender: Address, from: &Address, amount: i128) {
    spender.require_auth();
    check_amount(env, amount);
    let key = DataKey::Allowance(from.clone(), spender);
    let (available, until) = read_allowance(env, &key);
    if available < amount {
        panic_with_error!(env, Error::InsufficientAllowance);
    }
    write_allowance(env, &key, available - amount, until);
}

#[cfg(test)]
mod test;
