import { deployments, extend, options } from "./stellar.mjs";

const { days } = options("node scripts/extend.mjs [--days 35]", {
  days: { type: "string", default: "35" },
});
if (!/^[1-9]\d{0,2}$/.test(days)) throw new Error("--days must be a whole number of days");

const { token, live, replay } = deployments();
for (const id of [token, replay.oracle, live.vault, replay.vault]) extend(id, Number(days));
