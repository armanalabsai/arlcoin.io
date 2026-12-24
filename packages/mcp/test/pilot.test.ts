// Customers of the record checks on a real SQLite database built from db/verification: a key
// that was revoked, the monthly quota, what is kept of a check, the weekly report, the export and
// the deletion, and that one customer never reads another's rows.

import assert from "node:assert/strict";
import { readFileSync, readdirSync } from "node:fs";
import { join } from "node:path";
import { DatabaseSync } from "node:sqlite";
import { describe, it } from "node:test";
import { fileURLToPath } from "node:url";

import { d1PaidCheckStore, handlePaidCheck, sha256Hex, USDC_CENT } from "../src/paidChecks.ts";
import { d1PilotStore, summarize, weekOf } from "../src/pilot.ts";
import type { D1Like } from "../src/queue.ts";

const MIGRATIONS = fileURLToPath(new URL("../../../db/verification", import.meta.url));
const load = (name: string) =>
  JSON.parse(
    readFileSync(
      new URL(`../../../examples/order-proof/demo/${name}.json`, import.meta.url),
      "utf8",
    ),
  ) as Record<string, unknown>;
const orders = { registry: load("registry"), orders: load("orders") };
const fee = {
  recipient: "0x4d9be214f71b391574a3A8dbE145AeF142eB0c13",
  usdcPerRecord: USDC_CENT,
} as const;
// Thursday 14 January 2027, 12:00 UTC.
const NOW = Date.UTC(2027, 0, 14, 12) / 1000;

function database(before?: string): DatabaseSync {
  const db = new DatabaseSync(":memory:");
  db.exec("PRAGMA foreign_keys = ON");
  for (const file of readdirSync(MIGRATIONS)
    .filter((f) => f.endsWith(".sql"))
    .sort()) {
    if (before !== undefined && file >= before) break;
    db.exec(readFileSync(join(MIGRATIONS, file), "utf8"));
  }
  return db;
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

/** Two customers: `shop` with a quota of `quota` records and two keys, `other` with one key. */
async function world(quota: number | null = 10) {
  const db = database();
  const hash = async (key: string) => sha256Hex(key);
  db.prepare("INSERT INTO customers (id, name, monthly_quota, created_at) VALUES (?, ?, ?, ?)").run(
    "shop",
    "Shop",
    quota,
    NOW,
  );
  db.prepare("INSERT INTO customers (id, name, monthly_quota, created_at) VALUES (?, ?, ?, ?)").run(
    "other",
    "Other",
    100,
    NOW,
  );
  const add = db.prepare(
    "INSERT INTO check_accounts (key_hash, name, plan, free_until, created_at, customer) VALUES (?, ?, 'invoice', 0, ?, ?)",
  );
  add.run(await hash("arl_shop_1"), "Shop key 1", NOW, "shop");
  add.run(await hash("arl_shop_2"), "Shop key 2", NOW, "shop");
  add.run(await hash("arl_other"), "Other key", NOW, "other");
  const options = {
    fee,
    store: d1PaidCheckStore(d1(db)),
    pilot: d1PilotStore(d1(db)),
    now: () => NOW,
  };
  const check = (key: string, body: unknown = orders) =>
    handlePaidCheck(
      new Request("https://arlcoin.io/api/v1/checks/order-proof", {
        method: "POST",
        headers: { "x-arl-key": key },
        body: JSON.stringify(body),
      }),
      options,
    );
  const get = (path: string, key?: string) =>
    handlePaidCheck(
      new Request(`https://arlcoin.io/api/v1/checks/${path}`, {
        headers: key ? { "x-arl-key": key } : {},
      }),
      options,
    );
  return { db, options, check, get, hash };
}

const json = async (r: Response) => (await r.json()) as Record<string, unknown>;

describe("customers of the record checks", () => {
  it("refuses a revoked key and counts nothing for it", async () => {
    const w = await world();
    w.db
      .prepare("UPDATE check_accounts SET revoked_at = ? WHERE key_hash = ?")
      .run(NOW - 60, await w.hash("arl_shop_1"));
    const r = await w.check("arl_shop_1");
    assert.equal(r.status, 401);
    assert.match(String((await json(r)).error), /revoked/);
    assert.equal(w.db.prepare("SELECT COUNT(*) AS n FROM check_log").get()?.n, 0);
    assert.equal(w.db.prepare("SELECT COUNT(*) AS n FROM customer_usage").get()?.n, 0);
    // The customer's other key still works.
    assert.equal((await w.check("arl_shop_2")).status, 200);
  });

  it("counts every key of a customer against one monthly quota and refuses what is above it", async () => {
    const w = await world(10);
    const first = await w.check("arl_shop_1");
    assert.equal(first.status, 200);
    assert.deepEqual((await json(first)).billing, {
      charged: false,
      reason: "customer agreement",
      month: "2027-01",
      quota: 10,
      used: 4,
    });
    assert.equal((await w.check("arl_shop_2")).status, 200);
    // 8 of 10 used: four more do not fit, and nothing is counted or logged for the refusal.
    const over = await w.check("arl_shop_1");
    assert.equal(over.status, 429);
    const body = await json(over);
    assert.match(String(body.error), /monthly quota/);
    assert.deepEqual(body.quota, { month: "2027-01", quota: 10, used: 8, asked: 4 });
    assert.equal(body.orders, undefined);
    assert.equal(
      w.db.prepare("SELECT records FROM customer_usage WHERE customer = 'shop'").get()?.records,
      8,
    );
    assert.equal(w.db.prepare("SELECT COUNT(*) AS n FROM check_log").get()?.n, 2);
    // Another customer's quota is its own.
    assert.equal((await w.check("arl_other")).status, 200);
  });

  it("keeps a check as counts, hashes and amounts, with no order content", async () => {
    const w = await world();
    const result = await json(await w.check("arl_shop_1"));
    const row = w.db.prepare("SELECT * FROM check_log").get() as Record<string, unknown>;
    assert.deepEqual(
      { ...row, id: undefined },
      {
        id: undefined,
        customer: "shop",
        at: NOW,
        kind: "order-proof",
        records: 4,
        clean: 2,
        flagged: 2,
        missing_signatures: 0,
        suspicious_returns: 1,
        not_received_claims: 1,
        claims_contradicted: 1,
        held_value: '{"USDC":"249000000"}',
        held_without_price: 0,
        records_sha256: result.orders_sha256,
      },
    );
    const everything = JSON.stringify(w.db.prepare("SELECT * FROM check_log").all());
    for (const id of ["A-1001", "A-1003", "A-1004"]) assert.ok(!everything.includes(id));
  });

  it("counts a refused event as a missing signature and a held record without a price apart", () => {
    const s = summarize(
      "order-proof",
      {
        orders_sha256: "ab".repeat(32),
        orders: [
          {
            order_id: "1",
            refund: "hold",
            claim: "none",
            ok: false,
            findings: [{ code: "return_serial_mismatch" }, { code: "bad_event" }],
            rejected_events: [{ index: 2 }, { index: 5 }],
          },
        ],
      },
      { orders: [{ order_id: "1", events: [{ type: "shipped", data: {} }] }] },
    );
    assert.equal(s.missing_signatures, 2);
    assert.equal(s.suspicious_returns, 1);
    assert.equal(s.held_value, "{}");
    assert.equal(s.held_without_price, 1);
  });

  it("reports a customer's week from its own rows only", async () => {
    const w = await world();
    await w.check("arl_shop_1");
    await w.check("arl_other");
    await w.check("arl_other");
    assert.equal(weekOf(NOW), "2027-01-11");
    const r = await w.get("report?week=2027-01-11", "arl_shop_2");
    assert.equal(r.status, 200);
    assert.deepEqual(await json(r), {
      customer: "shop",
      week: { from: "2027-01-11", to: "2027-01-17" },
      checks: 1,
      records: 4,
      clean: 2,
      flagged: 2,
      missing_signatures: 0,
      suspicious_returns: 1,
      not_received_claims: 1,
      claims_contradicted: 1,
      flagged_rate: "50.0%",
      held_value: { USDC: "249000000" },
      held_without_price: 0,
      held_value_note:
        "The sum of the order prices you sent for the records whose refund was held or whose not-received claim was contradicted. It is what was at stake in those records, not money ARL recovered.",
    });
    // The week before holds nothing, and says so with zeros and no rate.
    const empty = await json(await w.get("report?week=2027-01-04", "arl_shop_1"));
    assert.equal(empty.checks, 0);
    assert.equal(empty.flagged_rate, null);
    assert.deepEqual(empty.held_value, {});
    // Without a key, or with a week that is not a Monday, there is no report.
    assert.equal((await w.get("report?week=2027-01-11")).status, 401);
    assert.equal((await w.get("report?week=2027-01-12", "arl_shop_1")).status, 400);
  });

  it("exports a customer's own rows as JSON or CSV", async () => {
    const w = await world();
    await w.check("arl_shop_1");
    await w.check("arl_other");
    const asJson = await json(await w.get("export", "arl_shop_1"));
    assert.equal(asJson.customer, "shop");
    assert.equal((asJson.checks as unknown[]).length, 1);
    const csv = await w.get("export?format=csv", "arl_shop_1");
    assert.match(csv.headers.get("content-type") ?? "", /text\/csv/);
    const lines = (await csv.text()).trim().split("\n");
    assert.equal(
      lines[0],
      "at,kind,records,clean,flagged,missing_signatures,suspicious_returns,not_received_claims,claims_contradicted,held_value,held_without_price,records_sha256",
    );
    assert.equal(lines.length, 2);
    assert.match(lines[1] ?? "", /^2027-01-14T12:00:00Z,order-proof,4,2,2,0,1,1,1,/);
    // The other customer checked twice more: its export holds its own two rows, not three.
    await w.check("arl_other");
    const others = (await (await w.get("export?format=csv", "arl_other")).text()).trim();
    assert.equal(others.split("\n").length, 3);
  });

  it("deletes one customer's check rows and usage, and leaves the other's", async () => {
    const w = await world();
    await w.check("arl_shop_1");
    await w.check("arl_other");
    assert.deepEqual(await w.options.pilot.erase("shop"), { checks: 1, months: 1 });
    assert.equal(
      w.db.prepare("SELECT COUNT(*) AS n FROM check_log WHERE customer = 'shop'").get()?.n,
      0,
    );
    assert.equal(
      w.db.prepare("SELECT COUNT(*) AS n FROM check_log WHERE customer = 'other'").get()?.n,
      1,
    );
    assert.equal(
      w.db.prepare("SELECT COUNT(*) AS n FROM customer_usage WHERE customer = 'other'").get()?.n,
      1,
    );
  });

  it("answers a health read with counts only", async () => {
    const w = await world();
    await w.check("arl_shop_1");
    const r = await w.get("health");
    assert.equal(r.status, 200);
    assert.deepEqual(await json(r), { ok: true, last_24h: { checks: 1, records: 4 } });
  });

  it("says so, with 503, when the health read cannot reach the check records", async () => {
    const db = database("0014");
    const r = await handlePaidCheck(new Request("https://arlcoin.io/api/v1/checks/health"), {
      fee,
      store: d1PaidCheckStore(d1(db)),
      pilot: d1PilotStore(d1(db)),
      now: () => NOW,
    });
    assert.equal(r.status, 503);
    assert.deepEqual(await json(r), { ok: false, error: "the check records cannot be read" });
  });

  it("still serves a key on a database that has no customer tables yet", async () => {
    const db = database("0014");
    db.prepare(
      "INSERT INTO check_accounts (key_hash, name, plan, free_until, created_at) VALUES (?, 'Old', 'invoice', 0, ?)",
    ).run(await sha256Hex("arl_old"), NOW);
    const r = await handlePaidCheck(
      new Request("https://arlcoin.io/api/v1/checks/order-proof", {
        method: "POST",
        headers: { "x-arl-key": "arl_old" },
        body: JSON.stringify(orders),
      }),
      { fee, store: d1PaidCheckStore(d1(db)), pilot: d1PilotStore(d1(db)), now: () => NOW },
    );
    assert.equal(r.status, 200);
    assert.deepEqual((await json(r)).billing, {
      charged: false,
      reason: "monthly free records",
      free_left: 996,
    });
  });
});
