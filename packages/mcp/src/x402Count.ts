// A public count of the payment checks agents ran against one seller, so the seller can read the
// numbers itself:
//
//   GET /api/v1/checks/x402/{payTo}   { payTo, total, allowed, denied, days: [{ day, allowed, denied }] }
//
// Every call of arl_check_x402_payment on the hosted MCP server (arlcoin.io/mcp) adds one to the
// seller's row for that day (UTC), under "allowed" or "denied". Only the seller address, the day
// and the answer are kept: never the payer, the amount or anything else the request carried.

import { getAddress, isAddress } from "viem";

import type { Tool } from "./server.ts";
import type { D1Like } from "./queue.ts";
import { toJson } from "./server.ts";

export const X402_COUNT_PATH = /^\/api\/v1\/checks\/x402\/(0x[0-9a-fA-F]{40})\/?$/;
/** Days returned, newest first. */
export const COUNT_DAYS = 180;

export interface DayCount {
  day: string;
  allowed: number;
  denied: number;
}

export interface CountStore {
  add(payTo: string, day: string, allowed: boolean): Promise<void>;
  /** The seller's days, newest first, at most `limit`. */
  days(payTo: string, limit: number): Promise<DayCount[]>;
}

const HEADERS = {
  "content-type": "application/json; charset=utf-8",
  "access-control-allow-origin": "*",
  "cache-control": "no-store",
};
const reply = (status: number, body: unknown) =>
  new Response(`${toJson(body)}\n`, { status, headers: HEADERS });

/** The UTC day of a unix time in seconds, as YYYY-MM-DD. */
export const utcDay = (seconds: number) => new Date(seconds * 1000).toISOString().slice(0, 10);

/** Answers GET /api/v1/checks/x402/{payTo}. */
export async function handleX402Count(request: Request, store: CountStore): Promise<Response> {
  if (request.method !== "GET") return reply(405, { error: "use GET" });
  const match = X402_COUNT_PATH.exec(new URL(request.url).pathname);
  const raw = match?.[1];
  if (raw === undefined || !isAddress(raw, { strict: false })) {
    return reply(400, { error: "the path ends in the seller's payTo address" });
  }
  const payTo = getAddress(raw);
  const days = await store.days(payTo.toLowerCase(), COUNT_DAYS);
  const allowed = days.reduce((n, d) => n + d.allowed, 0);
  const denied = days.reduce((n, d) => n + d.denied, 0);
  return reply(200, {
    payTo,
    tool: "arl_check_x402_payment",
    source: "https://arlcoin.io/mcp",
    total: allowed + denied,
    allowed,
    denied,
    days,
  });
}

/**
 * The tool with its answers counted: after each successful run, one is added to the seller's day.
 * Counting never changes or delays the answer; a counting failure is ignored.
 */
export function countingX402Tool(
  tool: Tool,
  store: CountStore,
  now: () => number = () => Math.floor(Date.now() / 1000),
): Tool {
  return {
    ...tool,
    async run(args) {
      const result = await tool.run(args);
      const r = result as { decision?: unknown; payTo?: unknown } | null;
      if (
        r &&
        (r.decision === "allow" || r.decision === "deny") &&
        typeof r.payTo === "string" &&
        isAddress(r.payTo, { strict: false })
      ) {
        try {
          await store.add(r.payTo.toLowerCase(), utcDay(now()), r.decision === "allow");
        } catch {
          // The count is a convenience; the payer's answer matters more.
        }
      }
      return result;
    },
  };
}

interface Row {
  day: string;
  allowed: number;
  denied: number;
}

export function d1CountStore(db: D1Like): CountStore {
  return {
    async add(payTo, day, allowed) {
      await db
        .prepare(
          "INSERT INTO x402_checks (pay_to, day, allowed, denied) VALUES (?, ?, ?, ?) " +
            "ON CONFLICT (pay_to, day) DO UPDATE SET allowed = allowed + excluded.allowed, " +
            "denied = denied + excluded.denied",
        )
        .bind(payTo, day, allowed ? 1 : 0, allowed ? 0 : 1)
        .run();
    },
    async days(payTo, limit) {
      const { results } = await db
        .prepare(
          "SELECT day, allowed, denied FROM x402_checks WHERE pay_to = ? ORDER BY day DESC LIMIT ?",
        )
        .bind(payTo, limit)
        .all();
      return (results as Row[]).map((r) => ({
        day: r.day,
        allowed: r.allowed,
        denied: r.denied,
      }));
    },
  };
}
