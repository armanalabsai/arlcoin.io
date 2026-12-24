// Acceptance: one sample customer, end to end, on a database built from db/verification and with
// the real admin script. Customer and key are created, a quota is set, orders are checked, the
// weekly report and the export are read, the quota is reached, the key is revoked, and the
// customer's data is deleted.

import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { readFileSync, readdirSync } from "node:fs";
import { join } from "node:path";
import process from "node:process";
import { DatabaseSync } from "node:sqlite";
import { describe, it } from "node:test";
import { fileURLToPath } from "node:url";

import { d1PaidCheckStore, handlePaidCheck, USDC_CENT } from "../src/paidChecks.ts";
import { d1PilotStore } from "../src/pilot.ts";
import type { D1Like } from "../src/queue.ts";

const ROOT = fileURLToPath(new URL("../../..", import.meta.url));
const MIGRATIONS = join(ROOT, "db", "verification");
const load = (name: string) =>
  JSON.parse(
    readFileSync(join(ROOT, "examples", "order-proof", "demo", `${name}.json`), "utf8"),
  ) as Record<string, unknown>;
const orders = { registry: load("registry"), orders: load("orders") };
const fee = {
  recipient: "0x4d9be214f71b391574a3A8dbE145AeF142eB0c13",
  usdcPerRecord: USDC_CENT,
} as const;

/** Runs the admin script as the operator would and returns what it printed. */
function admin(...args: string[]): { key?: string; sql: string } {
  const out = execFileSync(process.execPath, [join(ROOT, "scripts", "pilot-admin.mjs"), ...args], {
    encoding: "utf8",
  });
  const key = /^key \(.*\): (\S+)$/m.exec(out)?.[1];
  const sql = /^sql: (.*)$/m.exec(out)?.[1];
  assert.ok(sql, out);
  return { ...(key ? { key } : {}), sql };
}

function d1(db: DatabaseSync): D1Like {
  type Value = null | number | bigint | string;
  return {
    prepare: (sql) => ({
      bind: (...values) => {
        const statement = db.prepare(sql);
        const bound = values as Value[];
        return {
          first: () => Promise.resolve(statement.get(...bound) ?? null),
          all: () => Promise.resolve({ results: statement.all(...bound) }),
          run: () =>
            Promise.resolve({ meta: { changes: Number(statement.run(...bound).changes) } }),
        };
      },
    }),
  };
}

const count = (db: DatabaseSync, table: string) =>
  db.prepare(`SELECT COUNT(*) AS n FROM ${table}`).get()?.n;

describe("a sample customer, from sign-up to the weekly report", () => {
  it("runs end to end", async () => {
    const db = new DatabaseSync(":memory:");
    db.exec("PRAGMA foreign_keys = ON");
    for (const file of readdirSync(MIGRATIONS)
      .filter((f) => f.endsWith(".sql"))
      .sort()) {
      db.exec(readFileSync(join(MIGRATIONS, file), "utf8"));
    }
    // Monday 11 January 2027 09:00 UTC; the clock moves with the test.
    let now = Date.UTC(2027, 0, 11, 9) / 1000;
    const options = {
      fee,
      store: d1PaidCheckStore(d1(db)),
      pilot: d1PilotStore(d1(db)),
      now: () => now,
    };
    const call = (method: string, path: string, key: string, body?: unknown) =>
      handlePaidCheck(
        new Request(`https://arlcoin.io/api/v1/checks/${path}`, {
          method,
          headers: { "x-arl-key": key },
          ...(body === undefined ? {} : { body: JSON.stringify(body) }),
        }),
        options,
      );
    const json = async (r: Response) => (await r.json()) as Record<string, unknown>;

    // 1. The operator opens the customer with a quota of 10 records a month and issues a key.
    db.exec(admin("customer", "sample-shop", "Sample Shop", "10").sql);
    const issued = admin("key", "sample-shop", "Sample Shop production");
    assert.match(issued.key ?? "", /^arl_[\w-]{32}$/);
    assert.ok(!issued.sql.includes(issued.key ?? ""), "the key itself is never stored");
    db.exec(issued.sql);
    const key = issued.key ?? "";

    // 2. The customer checks its orders on Monday and again on Wednesday.
    const first = await call("POST", "order-proof", key, orders);
    assert.equal(first.status, 200);
    const firstBody = await json(first);
    assert.equal((firstBody.orders as unknown[]).length, 4);
    assert.deepEqual(firstBody.billing, {
      charged: false,
      reason: "customer agreement",
      month: "2027-01",
      quota: 10,
      used: 4,
    });
    now += 2 * 86_400;
    assert.equal((await call("POST", "order-proof", key, orders)).status, 200);

    // 3. The weekly report, from the customer's own rows.
    const report = await json(await call("GET", "report?week=2027-01-11", key));
    assert.deepEqual(
      {
        checks: report.checks,
        records: report.records,
        missing_signatures: report.missing_signatures,
        suspicious_returns: report.suspicious_returns,
        not_received_claims: report.not_received_claims,
        claims_contradicted: report.claims_contradicted,
        flagged_rate: report.flagged_rate,
        held_value: report.held_value,
      },
      {
        checks: 2,
        records: 8,
        missing_signatures: 0,
        suspicious_returns: 2,
        not_received_claims: 2,
        claims_contradicted: 2,
        flagged_rate: "50.0%",
        held_value: { USDC: "498000000" },
      },
    );

    // 4. The export.
    const csv = await (await call("GET", "export?format=csv", key)).text();
    assert.equal(csv.trim().split("\n").length, 3);

    // 5. The third check does not fit in the quota; the operator raises it and it does.
    const over = await call("POST", "order-proof", key, orders);
    assert.equal(over.status, 429);
    db.exec(admin("quota", "sample-shop", "20").sql);
    assert.equal((await call("POST", "order-proof", key, orders)).status, 200);

    // 6. The key is revoked: checks and reads both stop.
    db.exec(admin("revoke", key).sql);
    assert.equal((await call("POST", "order-proof", key, orders)).status, 401);
    assert.equal((await call("GET", "report", key)).status, 401);
    assert.equal((await call("GET", "export", key)).status, 401);

    // 7. The customer asks for deletion: first its check data, then everything.
    db.exec(admin("erase", "sample-shop").sql);
    assert.equal(count(db, "check_log"), 0);
    assert.equal(count(db, "customer_usage"), 0);
    assert.equal(count(db, "customers"), 1);
    db.exec(admin("close", "sample-shop").sql);
    for (const table of ["customers", "check_accounts", "check_usage"]) {
      assert.equal(count(db, table), 0, table);
    }
  });

  it("refuses a malformed command without printing SQL", () => {
    for (const args of [
      ["customer", "Bad Id", "Name"],
      ["customer", "ok-id", "Name", "0"],
      ["key", "ok-id"],
      ["revoke-hash", "not-a-hash"],
      ["quota", "ok-id", "many"],
      ["erase", "x'; DROP TABLE customers; --"],
      ["nothing"],
    ]) {
      assert.throws(() => admin(...args), /usage:/, args.join(" "));
    }
  });

  it("escapes a quote in a name", () => {
    const db = new DatabaseSync(":memory:");
    for (const file of readdirSync(MIGRATIONS)
      .filter((f) => f.endsWith(".sql"))
      .sort()) {
      db.exec(readFileSync(join(MIGRATIONS, file), "utf8"));
    }
    db.exec(admin("customer", "obriens", "O'Brien's Shop").sql);
    assert.equal(db.prepare("SELECT name FROM customers").get()?.name, "O'Brien's Shop");
  });
});
