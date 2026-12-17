// Appends one run of the Uptime workflow to the uptime log.
// Usage: node scripts/uptime-record.mjs <log.json> <success|failure|cancelled|skipped>
// A missing or unreadable log starts a new one. Cancelled and skipped runs are not recorded:
// they checked nothing.
import { readFileSync, writeFileSync } from "node:fs";
import process from "node:process";

import { appendRun } from "../apps/web/src/content/uptime.ts";

const [file, result] = process.argv.slice(2);
if (!file || !result) {
  process.stderr.write("usage: node scripts/uptime-record.mjs <log.json> <result>\n");
  process.exit(2);
}
if (result !== "success" && result !== "failure") {
  process.stdout.write(`run ${result}: not recorded\n`);
  process.exit(0);
}
let log = [];
try {
  log = JSON.parse(readFileSync(file, "utf8"));
} catch {
  process.stdout.write("no readable log: starting a new one\n");
}
const next = appendRun(log, { t: new Date().toISOString(), ok: result === "success" });
writeFileSync(file, `${JSON.stringify(next)}\n`);
process.stdout.write(`recorded ${result}; ${String(next.length)} runs in the log\n`);
