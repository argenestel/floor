import { setTimeout as sleep } from "node:timers/promises";
import { deployments, options, read, send } from "./stellar.mjs";

const { watch } = options("node scripts/keeper.mjs [--watch]", { watch: { type: "boolean" } });
const data = deployments();

function pass() {
  let settled = 0;
  let failed = 0;
  for (const name of ["live", "replay"]) {
    let vault, count;
    try {
      vault = data[name].vault;
      count = BigInt(read(vault, "vault").policies);
    } catch (error) {
      console.error(name, "vault scan failed", error.message);
      failed++;
      continue;
    }

    // The vault assigns the previous value of its lifetime policy counter as the ID.
    for (let id = 0n; id < count; id++) {
      try {
        const policy = read(vault, "policy", { id });
        if (BigInt(policy.id) !== id) throw new Error("Policy ID mismatch");
        if ([1, 2, "1", "2", "Settled", "Refunded"].includes(policy.status)) continue;
        if (![0, "0", "Open"].includes(policy.status)) throw new Error("Unknown policy status");
        if (BigInt(policy.expiry) > BigInt(Math.floor(Date.now() / 1000))) continue;
        const payout = BigInt(send(vault, "settle", { id }));
        console.log(name, "settled floor", String(id), "payout", String(payout));
        settled++;
      } catch (error) {
        console.error(name, "floor", String(id), "failed", error.message);
        failed++;
      }
    }
  }
  console.log(`Keeper pass finished with ${settled} settled and ${failed} failed`);
  return failed;
}

do {
  const failures = pass();
  if (!watch) {
    if (failures) process.exitCode = 1;
    break;
  }
  await sleep(15_000);
} while (true);
