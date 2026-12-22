import assert from "node:assert/strict";
import { setTimeout as sleep } from "node:timers/promises";
import { deployments, options, publicKey, read, send } from "./stellar.mjs";

options("node scripts/smoke.mjs");
const { token, replay: { vault, oracle, resolution } } = deployments();
const buyer = publicKey();
const currency = "BRL";
// At this size, even the contract's intermediate 1e-9 ratio precision is exact in base units.
const amount = 100n * 10n ** 7n;
const scale = 10n ** 21n; // 7 rate decimals + 14 oracle decimals
const step = BigInt(resolution);
assert.equal(step, 10n);

send(token, "faucet", { to: buyer });
const balance = id => BigInt(read(token, "balance", { id }));
const buyerBefore = balance(buyer);
const config = read(vault, "config");
assert.equal(config.token, token);
assert.equal(config.oracle, oracle);
assert.equal(BigInt(config.cap_bps), 1000n);
const cap = amount * BigInt(config.cap_bps) / 10_000n;

const start = BigInt(read(oracle, "start"));
const series = read(oracle, "series", { currency }).map(BigInt);
function priceAt(timestamp) {
  assert(timestamp >= start && (timestamp - start) % step === 0n);
  return series[(timestamp - start) / step % BigInt(series.length)];
}
const latest = () => BigInt(read(oracle, "last_timestamp"));
const before = read(vault, "vault");
assert.equal(balance(vault), BigInt(before.assets));

function buy() {
  // A new print can arrive between the two simulations and transaction inclusion.
  // Retry only a stale quote or a definite contract rejection, never an ambiguous send.
  for (let attempt = 0; attempt < 3; attempt++) {
    const now = latest();
    // Just under the current rate, so a small move before inclusion does not void the order.
    const spot_rate = scale / priceAt(now);
    const floor_rate = spot_rate * 98n / 100n;
    const expiry = now + 10n * step;
    const order = { currency, amount, floor_rate, expiry };
    try {
      const quote = read(vault, "quote", order);
      if (BigInt(quote.price) !== priceAt(now)) continue;
      assert.equal(BigInt(quote.spot_rate), spot_rate);
      assert.equal(BigInt(quote.max_payout), cap);
      const max_premium = BigInt(quote.premium);
      assert(max_premium > 0n && max_premium <= cap);
      const id = BigInt(send(vault, "buy", {
        payer: buyer, beneficiary: buyer, ...order, max_premium,
      }));
      return { id, floor_rate, expiry, max_premium };
    } catch (error) {
      // InvalidFloorRate or PremiumTooHigh.
      if (!/Error\(Contract, #(4|9)\)/.test(error.message)) throw error;
    }
  }
  throw new Error("Could not buy at the current replay spot");
}

const { id, floor_rate, expiry, max_premium } = buy();
console.log(`Bought BRL floor ${id} at ${floor_rate}, expiring at ${expiry}`);
const policy = () => read(vault, "policy", { id });
const open = policy();
assert([0, "0", "Open"].includes(open.status));
assert.equal(BigInt(open.id), id);
assert.equal(open.beneficiary, buyer);
assert.equal(open.currency, currency);
assert.equal(BigInt(open.amount), amount);
assert.equal(BigInt(open.floor_rate), floor_rate);
assert.equal(BigInt(open.expiry), expiry);
assert.equal(BigInt(open.max_payout), cap);
const premium = BigInt(open.premium);
assert(premium > 0n && premium <= max_premium);

function checkVault(lockedDelta, payout) {
  const current = read(vault, "vault");
  assert.equal(BigInt(current.policies), BigInt(before.policies) + 1n);
  assert.equal(BigInt(current.shares), BigInt(before.shares));
  assert.equal(BigInt(current.locked), BigInt(before.locked) + lockedDelta);
  assert.equal(BigInt(current.assets), BigInt(before.assets) + premium - payout);
  assert.equal(balance(vault), BigInt(current.assets));
  assert.equal(balance(buyer), buyerBefore - premium + payout);
}

checkVault(cap, 0n);
// The local clock can cross expiry before the testnet ledger does.
await sleep(Math.max(0, Number(expiry) * 1000 - Date.now()));
for (let attempts = 0; latest() < expiry; attempts++) {
  if (attempts >= 6) throw new Error("Replay ledger did not reach expiry");
  await sleep(1500);
}

const paid = BigInt(send(vault, "settle", { id }));
const fixing = BigInt(read(vault, "fixing", { currency, expiry }));
assert.equal(fixing, (priceAt(expiry - 2n * step) + priceAt(expiry - step) + priceAt(expiry)) / 3n);
const shortfall = floor_rate * fixing - scale;
const uncapped = shortfall > 0n ? amount * shortfall / scale : 0n;
const expected = uncapped > cap ? cap : uncapped;
assert.equal(paid, expected);
const closed = policy();
assert([1, "1", "Settled"].includes(closed.status));
assert.equal(BigInt(closed.payout), expected);
checkVault(0n, expected);
console.log(`Floor ${id} settled. Fixing ${fixing}, premium ${premium}, payout ${paid}. Accounting verified.`);
