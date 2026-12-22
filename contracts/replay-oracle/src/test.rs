extern crate std;

use super::*;
use soroban_sdk::{map, symbol_short, testutils::Ledger, vec};

const START: u64 = 1_000;
const STEP: u32 = 10;

fn setup(env: &Env) -> ReplayOracleClient<'_> {
    env.ledger().set_timestamp(START);
    let series: Map<Symbol, Vec<i128>> =
        map![env, (symbol_short!("BRL"), vec![env, 100i128, 110, 120])];
    let id = env.register(ReplayOracle, (START, STEP, series));
    ReplayOracleClient::new(env, &id)
}

fn brl() -> Asset {
    Asset::Other(symbol_short!("BRL"))
}

#[test]
fn walks_through_the_series_and_loops() {
    let env = Env::default();
    let oracle = setup(&env);
    for (elapsed, price) in [
        (0, 100),
        (9, 100),
        (10, 110),
        (29, 120),
        (30, 100),
        (45, 110),
    ] {
        env.ledger().set_timestamp(START + elapsed);
        assert_eq!(oracle.lastprice(&brl()).unwrap().price, price);
    }
}

#[test]
fn past_prices_do_not_change_and_future_prices_are_hidden() {
    let env = Env::default();
    let oracle = setup(&env);
    env.ledger().set_timestamp(START + 25);
    let past = PriceData {
        price: 110,
        timestamp: START + 10,
    };
    assert_eq!(oracle.price(&brl(), &(START + 14)), Some(past));
    assert_eq!(oracle.price(&brl(), &(START + 26)), None);
    assert_eq!(oracle.price(&brl(), &(START - 1)), None);
}

#[test]
fn unknown_assets_have_no_price() {
    let env = Env::default();
    let oracle = setup(&env);
    assert_eq!(oracle.lastprice(&Asset::Other(symbol_short!("EUR"))), None);
    let token = Asset::Stellar(oracle.address.clone());
    assert_eq!(oracle.lastprice(&token), None);
}

#[test]
#[should_panic(expected = "Error(Contract, #2)")]
fn rejects_a_price_of_zero() {
    let env = Env::default();
    let series: Map<Symbol, Vec<i128>> = map![&env, (symbol_short!("BRL"), vec![&env, 100i128, 0])];
    env.register(ReplayOracle, (START, STEP, series));
}

#[test]
#[should_panic(expected = "Error(Contract, #1)")]
fn rejects_an_empty_series() {
    let env = Env::default();
    let series: Map<Symbol, Vec<i128>> = map![&env, (symbol_short!("BRL"), vec![&env])];
    env.register(ReplayOracle, (START, STEP, series));
}
