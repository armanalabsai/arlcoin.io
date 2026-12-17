#!/usr/bin/env node
// Issues a key for the paid record checks (packages/mcp/src/paidChecks.ts).
// Prints the key once (give it to the account holder) and the SQL that stores only its SHA-256.
//
//   node scripts/issue-check-key.mjs "Shop name" [pay|invoice] [free-months]
//   npx wrangler d1 execute arl-verification --remote --command "<the printed SQL>"
//
// free-months: 6 for the first two partners and the first two pilots, 0 for everyone else.
import { createHash, randomBytes } from "node:crypto";
import process from "node:process";

const [name, plan = "pay", months = "0"] = process.argv.slice(2);
if (!name || name.length > 80 || !["pay", "invoice"].includes(plan) || !/^\d{1,2}$/.test(months)) {
  process.stderr.write(
    'usage: node scripts/issue-check-key.mjs "Name" [pay|invoice] [free-months]\n',
  );
  process.exit(1);
}
const key = `arl_${randomBytes(24).toString("base64url")}`;
const hash = createHash("sha256").update(key).digest("hex");
const now = Math.floor(Date.now() / 1000);
let freeUntil = 0;
if (Number(months) > 0) {
  const d = new Date();
  d.setUTCMonth(d.getUTCMonth() + Number(months));
  freeUntil = Math.floor(d.getTime() / 1000);
}
const sql = `INSERT INTO check_accounts (key_hash, name, plan, free_until, created_at) VALUES ('${hash}', '${name.replace(/'/g, "''")}', '${plan}', ${freeUntil}, ${now});`;
process.stdout.write(`key (send it to the account holder, it is not stored): ${key}\n`);
process.stdout.write(`sql: ${sql}\n`);
