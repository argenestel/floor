# Floor

**Paycheck protection for people who earn USDC and spend reais, pesos or euros.**

If you are paid in dollars and pay rent in reais, a falling dollar cuts your salary. With Floor you pick the lowest
exchange rate you can live with and pay a small fee. If the rate is below your floor on payday, the contract pays you the
difference in dollars, up to 10% of the paycheck. If the rate is above it, you keep the better rate and lose only the fee.

For example, you protect a $2,000 paycheck at 5.50 BRL per dollar and the rate drops to 5.20. The contract pays about
$115, so you can still buy 11,000 BRL, less the fee.

**Try it: https://floor-stellar.vercel.app**

Built for Stellar Hacks: Full Orbit (December 2026). **Stellar testnet only, unaudited, test money only.**

## What is different

- **No margin and no liquidations.** You pay once and can never owe more.
- **The vault can always pay.** The most a floor can pay is locked when it is sold.
- **Paychecks can arrive protected.** An employer can send a paycheck with the floor attached, in one transaction.
- **Nobody has to be trusted to settle.** Anyone can trigger settlement, and the money only goes to the floor's owner.

Currency forwards already exist on Stellar testnet (Equator, Parity). They need margin from both sides. Floor is a
one-off fee.

## How to run

Use the [live app](https://floor-stellar.vercel.app), or run it yourself with Node 22 and pnpm. The contracts are already deployed, so there is nothing to configure:

```sh
cd app && pnpm install && pnpm dev
```

Open the live app or the address it prints, then:

1. Choose **Try with a demo account**. It creates a throwaway testnet account with 5,000 test dollars.
2. Switch to **Fast demo** and choose **10 days**. It replays real 2025 rates, so ten trading days pass in 100 seconds.
3. Choose **Protect my paycheck**. **My floors** opens with a countdown. After payday, choose **Settle now**.

Whether it pays depends on where the replay is. The dollar falls for most of the loop, but not every day.

### Tests

```sh
cargo test                                   # contracts
cd app && pnpm test                          # app maths, dates and error messages
cd app && pnpm build && CHROMIUM=$(command -v chromium) pnpm test:testnet   # buys and settles in a browser
STELLAR_BIN=stellar node scripts/smoke.mjs   # the same against the contract, checking every balance
```

`smoke.mjs` and the scripts below need Stellar CLI 30.1 and a `floor-deployer` identity, which `deploy.mjs` creates.

## Contracts on testnet

| Contract | Address |
|---|---|
| Vault, live rates | [`CDBHV7QFM6NIA5UY3HW5URXWYTH4K2ZJMRULQXW65BMZCM7MFQJPREVA`](https://stellar.expert/explorer/testnet/contract/CDBHV7QFM6NIA5UY3HW5URXWYTH4K2ZJMRULQXW65BMZCM7MFQJPREVA) |
| Vault, 2025 replay | [`CAJ7RT6D6C3ITPMWNAY6OUTTSJDFT7UW7IMEPBXJYO7QS7XYXXHKR2B2`](https://stellar.expert/explorer/testnet/contract/CAJ7RT6D6C3ITPMWNAY6OUTTSJDFT7UW7IMEPBXJYO7QS7XYXXHKR2B2) |
| Replay oracle | [`CAWFBYAAFEDDR45RBO7WJWI27EZYVZNO67R5TJQTR6HBEY44PUULK33N`](https://stellar.expert/explorer/testnet/contract/CAWFBYAAFEDDR45RBO7WJWI27EZYVZNO67R5TJQTR6HBEY44PUULK33N) |
| Test dollar (tUSD) | [`CCOMBLKLD3UJ6M43BGLNGS5WR7DFTVQ2PVWOPLRNOQ6GZD7SEKFJFR4Q`](https://stellar.expert/explorer/testnet/contract/CCOMBLKLD3UJ6M43BGLNGS5WR7DFTVQ2PVWOPLRNOQ6GZD7SEKFJFR4Q) |

A floor bought at 5.714 BRL per dollar on a 100 tUSD paycheck, and its payout of 0.63 tUSD:
[purchase](https://stellar.expert/explorer/testnet/tx/2a8738b76b7ee4d82922a5ea7eae2875f9dfaa264421dc9801678f73697705d9),
[settlement](https://stellar.expert/explorer/testnet/tx/2bb91b9645bc8f170e693390bc2856a8bbcb9237e428ae5377d4809583c83d4c).

## What is real and what is simulated

| Real | Simulated |
|---|---|
| Live rates come from Reflector's testnet currency feed | The dollar is our own test token, not USDC |
| Replay rates are European Central Bank reference rates, 9 April to 4 July 2025 | The replay squeezes one trading day into 10 seconds and loops |
| Pricing, locking, settlement and vault shares all run on-chain | The vaults hold test money that we deposited |

Reflector's testnet BRL rate can sit almost still for hours, which is why the replay exists. Replay prices are public in
advance, so that vault can be beaten on purpose. It shares nothing with the live one except the test token.

## How it works

`contracts/floor` is one vault with one oracle. It quotes a fee on-chain from the floor, the time to payday, a volatility
set per currency and how full the vault is. It locks the maximum payout, and settles against the average of the last three
oracle prices up to payday. Depositors earn the fees and carry the losses.

Deposits are priced as if no open floor pays out, and withdrawals as if every one pays its maximum. That stops
depositors from collecting fees they did not earn or leaving just before a loss.

[docs/INTERFACE.md](docs/INTERFACE.md) has every function, unit, error and formula.

| Folder | Contents |
|---|---|
| `contracts/floor` | The vault |
| `contracts/replay-oracle` | Replays past rates through the same interface as Reflector |
| `contracts/test-dollar` | Test token with an open faucet |
| `app` | The web app |
| `scripts` | Deploy, settle expired floors (`keeper.mjs`), pay contract rent (`extend.mjs`), check end to end |

## Known limits

- **Someone must settle within about 24 hours of payday.** Reflector keeps prices for a day. After that a floor can no
  longer pay out and only its fee can be refunded. `node scripts/keeper.mjs --watch` settles everything on time, but no
  hosted keeper is running yet.
- **Fees are an estimate.** The formula underprices extreme moves, and volatility is set by hand, not measured.
- **Live sales close at weekends** (Friday 21:00 to Sunday 22:00 UTC), but not on currency market holidays.
- **One oracle.** A wrong Reflector price would settle floors wrongly.
- **The admin** can pause new sales and change future pricing. It cannot move money or change a floor already sold.
- **With real USDC**, a recipient without a trustline could not be paid until they add one.
- **Demand is unproven**, and a currency option would need legal review in most countries before a real launch.

## License

[Apache-2.0](LICENSE)
