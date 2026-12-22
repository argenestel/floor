use soroban_sdk::{contractevent, Address, Symbol};

#[contractevent]
pub struct Bought {
    #[topic]
    pub beneficiary: Address,
    #[topic]
    pub currency: Symbol,
    pub id: u64,
    pub amount: i128,
    pub floor_rate: i128,
    pub premium: i128,
    pub max_payout: i128,
    pub expiry: u64,
}

#[contractevent]
pub struct Fixed {
    #[topic]
    pub currency: Symbol,
    pub expiry: u64,
    pub price: i128,
}

#[contractevent]
pub struct Settled {
    #[topic]
    pub beneficiary: Address,
    pub id: u64,
    pub payout: i128,
}

#[contractevent]
pub struct Refunded {
    #[topic]
    pub refund_to: Address,
    pub id: u64,
    pub premium: i128,
}

#[contractevent]
pub struct Deposited {
    #[topic]
    pub owner: Address,
    pub amount: i128,
    pub shares: i128,
}

#[contractevent]
pub struct Withdrawn {
    #[topic]
    pub owner: Address,
    pub amount: i128,
    pub shares: i128,
}
