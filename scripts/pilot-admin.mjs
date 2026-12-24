#!/usr/bin/env node
// Customers of the record checks (packages/mcp/src/pilot.ts, db/verification/0014_pilot.sql).
// Each command prints SQL; nothing is sent anywhere. Run the SQL yourself:
//
//   npx wrangler d1 execute arl-verification --remote --command "<the printed SQL>"
//
//   node scripts/pilot-admin.mjs customer <id> "Name" [monthly-quota]
//       a new customer; id is lower-case letters, digits and dashes; no quota = no limit
//   node scripts/pilot-admin.mjs key <customer-id> "Key name" [partner-id]
//       a new key for the customer; the key is printed once and only its SHA-256 is stored
//   node scripts/pilot-admin.mjs revoke <key>
//   node scripts/pilot-admin.mjs revoke-hash <sha256 of the key>
//       the key stops working at once; the customer's other keys keep working
//   node scripts/pilot-admin.mjs quota <customer-id> <monthly-quota|none>
//   node scripts/pilot-admin.mjs erase <customer-id>
//       deletes the customer's check rows and usage; the customer and its keys stay
//   node scripts/pilot-admin.mjs close <customer-id>
//       deletes everything kept about the customer, its keys and the customer itself
import { createHash, randomBytes } from "node:crypto";
import process from "node:process";
import { pathToFileURL } from "node:url";

const ID = /^[a-z0-9-]{2,40}$/;
const HASH = /^[0-9a-f]{64}$/;
const QUOTA = /^[1-9][0-9]{0,8}$/;
const text = (v) => `'${String(v).replace(/'/g, "''")}'`;
const sha256 = (v) => createHash("sha256").update(v).digest("hex");

export class UsageError extends Error {}

/**
 * The SQL of one command, and the new key when the command makes one.
 * `now` is Unix seconds; `newKey` makes the key (injected so a test can fix it).
 */
export function command(
  args,
  now = Math.floor(Date.now() / 1000),
  newKey = () => `arl_${randomBytes(24).toString("base64url")}`,
) {
  const [what, a, b, c] = args;
  const need = (ok, usage) => {
    if (!ok) throw new UsageError(usage);
  };
  switch (what) {
    case "customer": {
      need(
        ID.test(a ?? "") && b && b.length <= 80 && (c === undefined || QUOTA.test(c)),
        'customer <id> "Name" [monthly-quota]',
      );
      return {
        sql: [
          `INSERT INTO customers (id, name, monthly_quota, created_at) VALUES (${text(a)}, ${text(b)}, ${c ?? "NULL"}, ${String(now)});`,
        ],
      };
    }
    case "key": {
      need(
        ID.test(a ?? "") && b && b.length <= 80 && (c === undefined || ID.test(c)),
        'key <customer-id> "Key name" [partner-id]',
      );
      const key = newKey();
      return {
        key,
        sql: [
          `INSERT INTO check_accounts (key_hash, name, plan, free_until, created_at, partner, customer) VALUES (${text(sha256(key))}, ${text(b)}, 'invoice', 0, ${String(now)}, ${c ? text(c) : "NULL"}, ${text(a)});`,
        ],
      };
    }
    case "revoke":
    case "revoke-hash": {
      const hash = what === "revoke" ? (a ? sha256(a) : "") : (a ?? "");
      need(HASH.test(hash), what === "revoke" ? "revoke <key>" : "revoke-hash <sha256 of the key>");
      return {
        sql: [
          `UPDATE check_accounts SET revoked_at = ${String(now)} WHERE key_hash = ${text(hash)} AND revoked_at IS NULL;`,
        ],
      };
    }
    case "quota": {
      need(
        ID.test(a ?? "") && (b === "none" || QUOTA.test(b ?? "")),
        "quota <customer-id> <monthly-quota|none>",
      );
      return {
        sql: [
          `UPDATE customers SET monthly_quota = ${b === "none" ? "NULL" : b} WHERE id = ${text(a)};`,
        ],
      };
    }
    case "erase": {
      need(ID.test(a ?? ""), "erase <customer-id>");
      return {
        sql: [
          `DELETE FROM check_log WHERE customer = ${text(a)};`,
          `DELETE FROM customer_usage WHERE customer = ${text(a)};`,
        ],
      };
    }
    case "close": {
      need(ID.test(a ?? ""), "close <customer-id>");
      return {
        sql: [
          `DELETE FROM check_log WHERE customer = ${text(a)};`,
          `DELETE FROM customer_usage WHERE customer = ${text(a)};`,
          `DELETE FROM check_usage WHERE key_hash IN (SELECT key_hash FROM check_accounts WHERE customer = ${text(a)});`,
          `DELETE FROM check_accounts WHERE customer = ${text(a)};`,
          `DELETE FROM customers WHERE id = ${text(a)};`,
        ],
      };
    }
    default:
      throw new UsageError("customer | key | revoke | revoke-hash | quota | erase | close");
  }
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  try {
    const out = command(process.argv.slice(2));
    if (out.key) {
      process.stdout.write(`key (send it to the customer, it is not stored): ${out.key}\n`);
    }
    process.stdout.write(`sql: ${out.sql.join(" ")}\n`);
  } catch (e) {
    if (!(e instanceof UsageError)) throw e;
    process.stderr.write(`usage: node scripts/pilot-admin.mjs ${e.message}\n`);
    process.exit(1);
  }
}
