import { readFileSync, writeFileSync } from "node:fs";
import {
  build, deploy, deployments, deploymentsFile, fundDeployer, options, send,
} from "./stellar.mjs";

const liveOracle = "CCSSOHTBL3LEWUCBBEB5NJFC2OKFRC74OWEIJIZLRJBGAAU4VMU5NV4W";
const step = 10;
const vols = { BRL: 1700, MXN: 1200, EUR: 900, ARS: 3500 };
const common = { cap_bps: 1000, min_strike_bps: 9000, max_utilisation_bps: 8000 };
const liveConfig = {
  ...common, max_price_age: 900, min_tenor: 3600, max_tenor: 7_776_000,
  year_secs: 31_536_000, grace: 86_400, market_hours: true,
};
const replayConfig = {
  ...common, max_price_age: 60, min_tenor: 50, max_tenor: 600,
  year_secs: 2520, grace: 3600, market_hours: false,
};

function currencies(names, max_locked_bps) {
  return Object.fromEntries(names.map(name => [name, { vol_bps: vols[name], max_locked_bps }]));
}

function reciprocal(rate) {
  if (!/^\d+(\.\d+)?$/.test(rate)) throw new Error("Invalid replay rate");
  const [whole, fraction = ""] = rate.split(".");
  const numerator = 10n ** (14n + BigInt(fraction.length));
  return (numerator / BigInt(whole + fraction)).toString();
}

function replaySeries() {
  const text = readFileSync(new URL("./replay-rates.json", import.meta.url), "utf8");
  // Quote decimal tokens before parsing, leaving JSON strings (including dates) intact.
  const { rates, base } = JSON.parse(text.replace(/"(?:[^"\\]|\\.)*"|-?\d+(?:\.\d+)?/g,
    token => token.startsWith('"') ? token : JSON.stringify(token)));
  if (base !== "USD") throw new Error("Expected USD replay rates");
  return Object.fromEntries(["BRL", "MXN"].map(name => {
    if (rates[name].length !== 60) throw new Error(`Expected 60 ${name} rates`);
    return [name, rates[name].map(reciprocal)];
  }));
}

const { "vaults-only": vaultsOnly } = options("node scripts/deploy.mjs [--vaults-only]", {
  "vaults-only": { type: "boolean" },
});
// Read this first, so a missing deployment fails before anything is sent.
const existing = vaultsOnly ? deployments() : null;
const series = replaySeries();
build();
const admin = fundDeployer();
console.log("Deployer", admin);
const token = existing?.token ?? deploy("test_dollar");
const replayOracle = existing?.replay.oracle ?? deploy("replay_oracle", {
  start: Math.floor(Date.now() / 1000), step, series,
});

function vault(oracle, resolution, settings, limits) {
  const config = { token, oracle, ...settings };
  const id = deploy("floor", { admin, config, currencies: limits });
  return { vault: id, oracle, resolution, currencies: Object.keys(limits) };
}

const live = vault(liveOracle, 300, liveConfig, currencies(Object.keys(vols), 4000));
const replay = vault(replayOracle, step, replayConfig, currencies(Object.keys(series), 6000));
for (const { vault } of [live, replay]) {
  for (let i = 0; i < 4; i++) send(token, "faucet", { to: admin });
  send(vault, "deposit", { owner: admin, amount: 20_000n * 10n ** 7n, min_shares: 1 });
}

// Publish the addresses only after both deposits succeed.
writeFileSync(deploymentsFile, JSON.stringify({ network: "testnet", token, live, replay }) + "\n");
