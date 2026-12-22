use soroban_sdk::{contracterror, contracttype, Address, Symbol};

/// Fixed at deployment.
#[contracttype]
#[derive(Clone, Debug, Eq, PartialEq)]
pub struct Config {
    pub token: Address,
    pub oracle: Address,
    /// The most a floor can pay, as a share of the protected amount.
    pub cap_bps: u32,
    /// The lowest floor allowed, as a share of today's rate. The highest is today's rate.
    pub min_strike_bps: u32,
    /// The most of the vault that open floors may lock.
    pub max_utilisation_bps: u32,
    pub max_price_age: u64,
    pub min_tenor: u64,
    pub max_tenor: u64,
    /// Seconds in a pricing year. Shorter than a real year when time is compressed.
    pub year_secs: u64,
    /// How long after expiry a floor without a fixing has to wait for a refund.
    pub grace: u64,
    /// Refuse sales and expiries while FX is closed for the weekend.
    pub market_hours: bool,
}

#[contracttype]
#[derive(Clone, Debug, Eq, PartialEq)]
pub struct CurrencyConfig {
    pub vol_bps: u32,
    /// The most of the vault that floors in this currency may lock.
    pub max_locked_bps: u32,
}

#[contracttype]
#[derive(Clone, Debug, Eq, PartialEq)]
pub struct Quote {
    pub price: i128,
    pub spot_rate: i128,
    pub premium: i128,
    pub max_payout: i128,
}

#[contracttype]
#[derive(Clone, Copy, Debug, Eq, PartialEq)]
#[repr(u32)]
pub enum Status {
    Open = 0,
    Settled = 1,
    Refunded = 2,
}

#[contracttype]
#[derive(Clone, Debug, Eq, PartialEq)]
pub struct Policy {
    pub id: u64,
    pub beneficiary: Address,
    /// Who gets the premium back if no settlement price can be recorded.
    pub refund_to: Address,
    pub currency: Symbol,
    pub amount: i128,
    pub floor_rate: i128,
    pub premium: i128,
    pub max_payout: i128,
    pub bought_at: u64,
    pub expiry: u64,
    pub status: Status,
    pub payout: i128,
}

#[contracttype]
#[derive(Clone, Debug, Eq, PartialEq)]
pub struct Vault {
    pub assets: i128,
    pub locked: i128,
    pub shares: i128,
    pub paused: bool,
    pub policies: u64,
}

#[contracttype]
#[derive(Clone, Debug, Eq, PartialEq)]
pub struct Position {
    pub shares: i128,
    /// What the shares pay out today.
    pub withdrawable: i128,
    /// What they would be worth if every open floor paid nothing.
    pub best_case: i128,
}

#[contracterror]
#[derive(Copy, Clone, Debug, Eq, PartialEq, PartialOrd, Ord)]
#[repr(u32)]
pub enum Error {
    InvalidConfig = 1,
    InvalidAmount = 2,
    UnknownCurrency = 3,
    InvalidFloorRate = 4,
    InvalidExpiry = 5,
    MarketClosed = 6,
    StalePrice = 7,
    NoPrice = 8,
    PremiumTooHigh = 9,
    VaultFull = 10,
    Paused = 11,
    NotFound = 12,
    NotOpen = 13,
    NotExpired = 14,
    /// A settlement price can still be recorded, so settle instead.
    StillRecoverable = 15,
    Slippage = 16,
    InsufficientShares = 17,
}
