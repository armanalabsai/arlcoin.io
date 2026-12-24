// Customers of the record checks: what is kept of each check, the monthly quota, the weekly
// report, the export and the deletion (db/verification/0014_pilot.sql).
//
//   GET /api/v1/checks/report?week=YYYY-MM-DD   the customer's week (a Monday, UTC); the current
//                                               week without `week`
//   GET /api/v1/checks/export?format=json|csv   every check row of the customer
//   GET /api/v1/checks/health                   checks in the last 24 hours, counts only, no key
//
// A key reads its own customer's rows and nothing else: the customer comes from the key, never
// from the request. A check is kept as counts, hashes and amounts per currency; the orders, their
// ids and the parties are not stored.

import type { D1Like } from "./queue.ts";

export type PilotKind = "order-proof" | "handover";

export interface Customer {
  readonly id: string;
  readonly name: string;
  /** Records the customer may check in a calendar month (UTC); undefined for no limit. */
  readonly monthlyQuota?: number;
}

/** What is kept of one check. */
export interface CheckSummary {
  readonly kind: PilotKind;
  readonly records: number;
  readonly clean: number;
  readonly flagged: number;
  readonly missing_signatures: number;
  readonly suspicious_returns: number;
  readonly not_received_claims: number;
  readonly claims_contradicted: number;
  /** JSON object, currency -> sum of the prices of the held or contradicted records. */
  readonly held_value: string;
  readonly held_without_price: number;
  readonly records_sha256: string;
}

export interface CheckRow extends CheckSummary {
  readonly at: number;
}

export interface PilotStore {
  customer(id: string): Promise<Customer | undefined>;
  /** Adds `records` to the customer's month if the total stays within `quota`; false if not. */
  reserve(customer: string, month: string, records: number, quota: number): Promise<boolean>;
  used(customer: string, month: string): Promise<number>;
  log(customer: string, at: number, summary: CheckSummary): Promise<void>;
  /** The customer's rows with `from <= at < to`, oldest first. */
  rows(customer: string, from: number, to: number): Promise<CheckRow[]>;
  /** Checks and records of every customer since `since`: counts only. */
  health(since: number): Promise<{ checks: number; records: number }>;
  /** Deletes the customer's check rows and usage; the customer and its keys stay. */
  erase(customer: string): Promise<{ checks: number; months: number }>;
}

const isRecord = (v: unknown): v is Record<string, unknown> =>
  v !== null && typeof v === "object" && !Array.isArray(v);
const list = (v: unknown): Record<string, unknown>[] =>
  Array.isArray(v) ? v.filter(isRecord) : [];
const MONEY = /^[0-9]{1,30}$/;
const CURRENCY = /^[A-Za-z0-9]{2,12}$/;
const SHA256 = /^[0-9a-f]{64}$/;

/** The price and currency the merchant's `order` event of each order states, by order id. */
function prices(input: unknown): Map<string, { price: bigint; currency: string }> {
  const out = new Map<string, { price: bigint; currency: string }>();
  for (const order of list(isRecord(input) ? input.orders : undefined)) {
    if (typeof order.order_id !== "string") continue;
    for (const event of list(order.events)) {
      const data = isRecord(event.data) ? event.data : {};
      if (
        event.type === "order" &&
        typeof data.price === "string" &&
        MONEY.test(data.price) &&
        typeof data.currency === "string" &&
        CURRENCY.test(data.currency)
      ) {
        out.set(order.order_id, { price: BigInt(data.price), currency: data.currency });
      }
    }
  }
  return out;
}

/**
 * What is kept of a check: `result` is the check's own answer, `input` the file that was checked
 * (read only for the prices of held records). Nothing here is estimated.
 */
export function summarize(kind: PilotKind, result: unknown, input: unknown): CheckSummary {
  const r = isRecord(result) ? result : {};
  const hash = kind === "order-proof" ? r.orders_sha256 : r.records_sha256;
  const records = list(kind === "order-proof" ? r.orders : r.records);
  const priced = kind === "order-proof" ? prices(input) : new Map<string, never>();
  const held = new Map<string, bigint>();
  let clean = 0;
  let missing = 0;
  let returns = 0;
  let claims = 0;
  let contradicted = 0;
  let unpriced = 0;
  for (const record of records) {
    if (record.ok === true) clean += 1;
    missing += Array.isArray(record.rejected_events) ? record.rejected_events.length : 0;
    const returnHeld =
      record.refund === "hold" &&
      list(record.findings).some((f) => typeof f.code === "string" && f.code.startsWith("return_"));
    if (returnHeld) returns += 1;
    if (record.claim === "supported" || record.claim === "contradicted") claims += 1;
    if (record.claim === "contradicted") contradicted += 1;
    if (kind === "order-proof" && (record.refund === "hold" || record.claim === "contradicted")) {
      const p = typeof record.order_id === "string" ? priced.get(record.order_id) : undefined;
      if (p) held.set(p.currency, (held.get(p.currency) ?? 0n) + p.price);
      else unpriced += 1;
    }
  }
  const value: Record<string, string> = {};
  for (const currency of [...held.keys()].sort()) value[currency] = String(held.get(currency));
  return {
    kind,
    records: records.length,
    clean,
    flagged: records.length - clean,
    missing_signatures: missing,
    suspicious_returns: returns,
    not_received_claims: claims,
    claims_contradicted: contradicted,
    held_value: JSON.stringify(value),
    held_without_price: unpriced,
    records_sha256: typeof hash === "string" && SHA256.test(hash) ? hash : "0".repeat(64),
  };
}

const DAY = 86_400;
const day = (unix: number): string => new Date(unix * 1000).toISOString().slice(0, 10);

/** The Monday (UTC) of the week `unix` falls in, as YYYY-MM-DD. */
export function weekOf(unix: number): string {
  const d = new Date(unix * 1000);
  const sinceMonday = (d.getUTCDay() + 6) % 7;
  return day(Math.floor(unix / DAY) * DAY - sinceMonday * DAY);
}

function addHeld(into: Map<string, bigint>, text: string): void {
  let parsed: unknown;
  try {
    parsed = JSON.parse(text);
  } catch {
    return;
  }
  if (!isRecord(parsed)) return;
  for (const [currency, amount] of Object.entries(parsed)) {
    if (typeof amount === "string" && MONEY.test(amount)) {
      into.set(currency, (into.get(currency) ?? 0n) + BigInt(amount));
    }
  }
}

export const HELD_VALUE_NOTE =
  "The sum of the order prices you sent for the records whose refund was held or whose not-received claim was contradicted. It is what was at stake in those records, not money ARL recovered.";

/** A customer's week, from its rows alone. */
export function weeklyReport(customer: string, monday: string, rows: readonly CheckRow[]) {
  const from = Date.parse(`${monday}T00:00:00Z`) / 1000;
  const held = new Map<string, bigint>();
  const sum = (pick: (r: CheckRow) => number) => rows.reduce((n, r) => n + pick(r), 0);
  for (const r of rows) addHeld(held, r.held_value);
  const records = sum((r) => r.records);
  const flagged = sum((r) => r.flagged);
  const value: Record<string, string> = {};
  for (const currency of [...held.keys()].sort()) value[currency] = String(held.get(currency));
  return {
    customer,
    week: { from: monday, to: day(from + 6 * DAY) },
    checks: rows.length,
    records,
    clean: sum((r) => r.clean),
    flagged,
    missing_signatures: sum((r) => r.missing_signatures),
    suspicious_returns: sum((r) => r.suspicious_returns),
    not_received_claims: sum((r) => r.not_received_claims),
    claims_contradicted: sum((r) => r.claims_contradicted),
    flagged_rate: records === 0 ? null : `${((flagged * 100) / records).toFixed(1)}%`,
    held_value: value,
    held_without_price: sum((r) => r.held_without_price),
    held_value_note: HELD_VALUE_NOTE,
  };
}

const CSV_COLUMNS = [
  "at",
  "kind",
  "records",
  "clean",
  "flagged",
  "missing_signatures",
  "suspicious_returns",
  "not_received_claims",
  "claims_contradicted",
  "held_value",
  "held_without_price",
  "records_sha256",
] as const;

const stamp = (unix: number): string => new Date(unix * 1000).toISOString().replace(".000Z", "Z");
const cell = (v: string | number): string => {
  const s = String(v);
  return /[",\n]/.test(s) ? `"${s.replaceAll('"', '""')}"` : s;
};

export function rowsToCsv(rows: readonly CheckRow[]): string {
  const lines = [CSV_COLUMNS.join(",")];
  for (const r of rows) {
    lines.push(CSV_COLUMNS.map((c) => cell(c === "at" ? stamp(r.at) : r[c])).join(","));
  }
  return `${lines.join("\n")}\n`;
}

const reply = (status: number, body: unknown) =>
  new Response(JSON.stringify(body, null, 2), {
    status,
    headers: { "content-type": "application/json; charset=utf-8", "cache-control": "no-store" },
  });

/** The report, export and health reads. `customerOf` names the customer of the request's key. */
export async function handlePilot(
  what: "report" | "export" | "health",
  request: Request,
  pilot: PilotStore | undefined,
  customerOf: () => Promise<string | Response>,
  now: number,
): Promise<Response> {
  if (request.method !== "GET") return reply(405, { error: "use GET" });
  if (!pilot) return reply(503, { error: "the check records cannot be read right now" });
  if (what === "health") {
    try {
      return reply(200, { ok: true, last_24h: await pilot.health(now - DAY) });
    } catch {
      return reply(503, { ok: false, error: "the check records cannot be read" });
    }
  }
  const customer = await customerOf();
  if (typeof customer !== "string") return customer;
  const url = new URL(request.url);
  if (what === "report") {
    const week = url.searchParams.get("week") ?? weekOf(now);
    const from = /^\d{4}-\d{2}-\d{2}$/.test(week) ? Date.parse(`${week}T00:00:00Z`) / 1000 : NaN;
    if (!Number.isFinite(from) || weekOf(from) !== week) {
      return reply(400, { error: "week must be a Monday as YYYY-MM-DD (UTC)" });
    }
    return reply(
      200,
      weeklyReport(customer, week, await pilot.rows(customer, from, from + 7 * DAY)),
    );
  }
  const rows = await pilot.rows(customer, 0, Number.MAX_SAFE_INTEGER);
  if (url.searchParams.get("format") === "csv") {
    return new Response(rowsToCsv(rows), {
      status: 200,
      headers: { "content-type": "text/csv; charset=utf-8", "cache-control": "no-store" },
    });
  }
  return reply(200, {
    customer,
    checks: rows.map((r) => ({
      ...r,
      at: stamp(r.at),
      held_value: JSON.parse(r.held_value) as unknown,
    })),
  });
}

export function d1PilotStore(db: D1Like): PilotStore {
  return {
    async customer(id) {
      const row = (await db
        .prepare("SELECT id, name, monthly_quota FROM customers WHERE id = ?")
        .bind(id)
        .first()) as { id: string; name: string; monthly_quota: number | null } | null;
      if (!row) return undefined;
      return {
        id: row.id,
        name: row.name,
        ...(row.monthly_quota === null ? {} : { monthlyQuota: row.monthly_quota }),
      };
    },
    async reserve(customer, month, records, quota) {
      // One statement, so two checks at the same moment cannot both take the last records.
      const res = await db
        .prepare(
          "INSERT INTO customer_usage (customer, month, records) SELECT ?, ?, ? WHERE ? <= ? ON CONFLICT (customer, month) DO UPDATE SET records = records + excluded.records WHERE customer_usage.records + excluded.records <= ?",
        )
        .bind(customer, month, records, records, quota, quota)
        .run();
      return res.meta.changes > 0;
    },
    async used(customer, month) {
      const row = (await db
        .prepare("SELECT records FROM customer_usage WHERE customer = ? AND month = ?")
        .bind(customer, month)
        .first()) as { records: number } | null;
      return row?.records ?? 0;
    },
    async log(customer, at, s) {
      await db
        .prepare(
          "INSERT INTO check_log (customer, at, kind, records, clean, flagged, missing_signatures, suspicious_returns, not_received_claims, claims_contradicted, held_value, held_without_price, records_sha256) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)",
        )
        .bind(
          customer,
          at,
          s.kind,
          s.records,
          s.clean,
          s.flagged,
          s.missing_signatures,
          s.suspicious_returns,
          s.not_received_claims,
          s.claims_contradicted,
          s.held_value,
          s.held_without_price,
          s.records_sha256,
        )
        .run();
    },
    async rows(customer, from, to) {
      const { results } = await db
        .prepare(
          "SELECT at, kind, records, clean, flagged, missing_signatures, suspicious_returns, not_received_claims, claims_contradicted, held_value, held_without_price, records_sha256 FROM check_log WHERE customer = ? AND at >= ? AND at < ? ORDER BY at, id",
        )
        .bind(customer, from, to)
        .all();
      return results as unknown as CheckRow[];
    },
    async health(since) {
      const row = (await db
        .prepare(
          "SELECT COUNT(*) AS checks, COALESCE(SUM(records), 0) AS records FROM check_log WHERE at >= ?",
        )
        .bind(since)
        .first()) as { checks: number; records: number } | null;
      return { checks: row?.checks ?? 0, records: row?.records ?? 0 };
    },
    async erase(customer) {
      const checks = await db
        .prepare("DELETE FROM check_log WHERE customer = ?")
        .bind(customer)
        .run();
      const months = await db
        .prepare("DELETE FROM customer_usage WHERE customer = ?")
        .bind(customer)
        .run();
      return { checks: checks.meta.changes, months: months.meta.changes };
    },
  };
}
