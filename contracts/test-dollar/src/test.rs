extern crate std;

use super::*;
use soroban_sdk::testutils::{Address as _, Ledger};

fn setup(env: &Env) -> (TestDollarClient<'_>, Address, Address) {
    env.ledger().set_sequence_number(100);
    let id = env.register(TestDollar, ());
    (
        TestDollarClient::new(env, &id),
        Address::generate(env),
        Address::generate(env),
    )
}

#[test]
fn metadata() {
    let env = Env::default();
    let (token, _, _) = setup(&env);
    assert_eq!(token.decimals(), 7);
    assert_eq!(token.name(), String::from_str(&env, "Floor Test Dollar"));
    assert_eq!(token.symbol(), String::from_str(&env, "tUSD"));
}

#[test]
fn anyone_can_mint_repeatedly() {
    let env = Env::default();
    let (token, owner, _) = setup(&env);
    assert_eq!(token.balance(&owner), 0);
    token.faucet(&owner);
    assert_eq!(token.balance(&owner), 50_000_000_000);
    token.faucet(&owner);
    assert_eq!(token.balance(&owner), 100_000_000_000);
}

#[test]
fn transfer_and_self_transfer() {
    let env = Env::default();
    let (token, owner, to) = setup(&env);
    env.mock_all_auths();
    token.faucet(&owner);
    token.transfer(&owner, &owner, &100);
    token.transfer(&owner, &to, &123);
    assert_eq!(token.balance(&owner), FAUCET - 123);
    assert_eq!(token.balance(&to), 123);
}

#[test]
fn delegated_transfer_spends_allowance() {
    let env = Env::default();
    let (token, owner, spender) = setup(&env);
    let to = Address::generate(&env);
    env.mock_all_auths();
    token.faucet(&owner);
    token.approve(&owner, &spender, &500, &150);
    token.transfer_from(&spender, &owner, &to, &200);
    assert_eq!(token.balance(&owner), FAUCET - 200);
    assert_eq!(token.balance(&to), 200);
    assert_eq!(token.allowance(&owner, &spender), 300);
}

#[test]
fn approvals_expire_after_the_last_valid_ledger() {
    let env = Env::default();
    let (token, owner, spender) = setup(&env);
    env.mock_all_auths();
    token.approve(&owner, &spender, &50, &105);
    env.ledger().set_sequence_number(105);
    assert_eq!(token.allowance(&owner, &spender), 50);
    env.ledger().set_sequence_number(106);
    assert_eq!(token.allowance(&owner, &spender), 0);
    assert_eq!(
        token.try_approve(&owner, &spender, &1, &105),
        Err(Ok(Error::InvalidExpiration.into()))
    );
    token.approve(&owner, &spender, &1, &106);
    token.approve(&owner, &spender, &0, &0);
    assert_eq!(token.allowance(&owner, &spender), 0);
}

#[test]
fn burn_and_burn_from() {
    let env = Env::default();
    let (token, owner, spender) = setup(&env);
    env.mock_all_auths();
    token.faucet(&owner);
    token.burn(&owner, &(FAUCET - 10));
    token.approve(&owner, &spender, &10, &200);
    token.burn_from(&spender, &owner, &10);
    assert_eq!(token.balance(&owner), 0);
    assert_eq!(token.allowance(&owner, &spender), 0);
}

#[test]
fn insufficient_balance_rolls_back_allowance() {
    let env = Env::default();
    let (token, owner, spender) = setup(&env);
    env.mock_all_auths();
    token.approve(&owner, &spender, &10, &200);
    assert_eq!(
        token.try_transfer_from(&spender, &owner, &spender, &10),
        Err(Ok(Error::InsufficientBalance.into()))
    );
    assert_eq!(token.allowance(&owner, &spender), 10);
}

#[test]
fn insufficient_allowance_and_negative_amounts() {
    let env = Env::default();
    let (token, owner, spender) = setup(&env);
    env.mock_all_auths();
    token.faucet(&owner);
    assert_eq!(
        token.try_burn_from(&spender, &owner, &1),
        Err(Ok(Error::InsufficientAllowance.into()))
    );
    assert_eq!(
        token.try_transfer(&owner, &spender, &-1),
        Err(Ok(Error::NegativeAmount.into()))
    );
    assert_eq!(
        token.try_approve(&owner, &spender, &-1, &200),
        Err(Ok(Error::NegativeAmount.into()))
    );
    assert_eq!(token.balance(&owner), FAUCET);
}
