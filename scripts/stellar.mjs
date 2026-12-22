import { spawnSync } from "node:child_process";
import { readFileSync } from "node:fs";
import { parseArgs } from "node:util";

const binary = process.env.STELLAR_BIN ?? "stellar";
export const identity = "floor-deployer";
export const deploymentsFile = new URL("../app/src/deployments.json", import.meta.url);
const networkArgs = ["--network", "testnet"];
const source = [...networkArgs, "--source-account", identity];

function requireTestnet(network) {
  if (network !== "testnet") throw new Error("Floor supports testnet only");
}

export function options(usage, extra = {}) {
  const { values } = parseArgs({
    options: {
      network: { type: "string", short: "n", multiple: true },
      help: { type: "boolean", short: "h" },
      ...extra,
    },
  });
  if (values.help) {
    console.log(usage + " [--network testnet]");
    process.exit(0);
  }
  requireTestnet(process.env.STELLAR_NETWORK ?? "testnet");
  for (const network of values.network ?? []) requireTestnet(network);
  if (process.env.STELLAR_RPC_URL || process.env.STELLAR_NETWORK_PASSPHRASE) {
    throw new Error("Unset RPC and passphrase overrides to use the testnet profile");
  }
  // A local profile named testnet can also point at a different network.
  const info = JSON.parse(cli(["network", "info", ...networkArgs, "--output", "json"]));
  if (info.passphrase !== "Test SDF Network ; September 2015") {
    throw new Error("Unexpected testnet passphrase");
  }
  return values;
}

export function deployments() {
  const data = JSON.parse(readFileSync(deploymentsFile, "utf8"));
  requireTestnet(data.network);
  return data;
}

// Never forward raw subprocess output, including error text from key management.
function cli(args, { transaction = false, optional = false } = {}) {
  const label = args.includes("--") && args[1] === "invoke"
    ? args[args.indexOf("--") + 1] : args.slice(0, 2).join(" ");
  const result = spawnSync(binary, args, {
    cwd: new URL("../", import.meta.url),
    encoding: "utf8",
    stdio: ["ignore", "pipe", "pipe"],
    timeout: args[1] === "build" ? 600_000 : 60_000,
  });
  const logs = result.stderr ?? "";
  if (transaction) {
    const hashes = new Set();
    for (const line of logs.split("\n")) {
      if (/transaction|\btx\b/i.test(line)) {
        for (const hash of line.match(/\b[0-9a-f]{64}\b/gi) ?? []) hashes.add(hash);
      }
    }
    for (const hash of hashes) console.log(label, "transaction", hash);
    if (!hashes.size && result.status === 0) console.warn(label, "CLI returned no transaction hash");
  }
  if (result.error) throw new Error(`stellar ${label} failed (${result.error.code})`);
  if (result.status !== 0) {
    if (optional) return null;
    if (args[1] === "fund" && /already (?:exists|funded)/i.test(logs)) return;
    const reason = logs.match(/Error\(Contract, #\d+\)/)?.[0]
      ?? logs.match(/Trapped|ResourceLimitExceeded|InsufficientRefundableFee|EntryArchived|Tx[A-Z]\w+/)?.[0]
      ?? `exit ${result.status}`;
    throw new Error(`stellar ${label} failed (${reason})`);
  }
  return result.stdout.trim();
}

export function build() {
  cli(["contract", "build", "--out-dir", "target/floor-deploy"]);
}

export function publicKey() {
  const address = cli(["keys", "public-key", identity]);
  if (!/^G[A-Z2-7]{55}$/.test(address)) throw new Error("Invalid deployer address");
  return address;
}

export function fundDeployer() {
  if (cli(["keys", "public-key", identity], { optional: true }) === null) {
    cli(["keys", "generate", identity, "--secure-store", "--fund", ...networkArgs]);
  } else {
    cli(["keys", "fund", identity, ...networkArgs]);
  }
  return publicKey();
}

function flags(args) {
  return Object.entries(args).flatMap(([name, value]) => [
    "--" + name.replaceAll("_", "-"),
    typeof value === "object" ? JSON.stringify(value) : String(value),
  ]);
}

function contractId(id) {
  if (!/^C[A-Z2-7]{55}$/.test(id)) throw new Error("Missing or invalid contract address");
  return id;
}

export function deploy(name, constructor) {
  const args = ["contract", "deploy", ...source, "--wasm", `target/floor-deploy/${name}.wasm`];
  if (constructor) args.push("--", ...flags(constructor));
  const id = contractId(cli(args, { transaction: true }));
  console.log(name, id);
  return id;
}

function invoke(id, fn, args, transaction) {
  const output = cli([
    "contract", "invoke", ...source, "--id", contractId(id),
    "--send", transaction ? "yes" : "no", "--", fn, ...flags(args),
  ], { transaction });
  // Keep unquoted large integers exact too, using Node 22's original JSON token.
  return output === "" ? null : JSON.parse(output, (_, value, context) =>
    typeof value === "number" && !Number.isSafeInteger(value) ? context.source : value);
}

/** Pay rent so that contracts and their code live for at least `days` more days. */
export function extend(ids, days) {
  const ledgers = String(days * 17_280);
  const args = ["contract", "extend", ...source, "--ledgers-to-extend", ledgers, "--ttl-ledger-only"];
  const hashes = ids.map(id =>
    cli(["contract", "info", "hash", "--id", contractId(id), ...networkArgs]));
  for (const id of ids) cli([...args, "--id", id], { transaction: true });
  // Contracts can share code, and its rent only needs paying once.
  for (const hash of new Set(hashes)) cli([...args, "--wasm-hash", hash], { transaction: true });
}

export const read = (id, fn, args = {}) => invoke(id, fn, args, false);
export const send = (id, fn, args = {}) => invoke(id, fn, args, true);
