import assert from "node:assert/strict";
import { describe, it } from "node:test";

import { getAddress } from "viem";

import type { Tool } from "../src/server.ts";
import {
  countingX402Tool,
  handleX402Count,
  utcDay,
  type CountStore,
  type DayCount,
} from "../src/x402Count.ts";

const SELLER = getAddress("0x00000000000000000000000000000000000000aa");

function memoryStore(): CountStore & { rows: Map<string, DayCount> } {
  const rows = new Map<string, DayCount>();
  return {
    rows,
    add(payTo, day, allowed) {
      const k = `${payTo}:${day}`;
      const r = rows.get(k) ?? { day, allowed: 0, denied: 0 };
      if (allowed) r.allowed += 1;
      else r.denied += 1;
      rows.set(k, r);
      return Promise.resolve();
    },
    days(payTo, limit) {
      return Promise.resolve(
        [...rows.entries()]
          .filter(([k]) => k.startsWith(`${payTo}:`))
          .map(([, v]) => ({ ...v }))
          .sort((a, b) => b.day.localeCompare(a.day))
          .slice(0, limit),
      );
    },
  };
}

const fakeTool = (decision: "allow" | "deny" | "throw"): Tool => ({
  name: "arl_check_x402_payment",
  description: "",
  inputSchema: {},
  run() {
    if (decision === "throw") return Promise.reject(new Error("bad input"));
    return Promise.resolve({ decision, payTo: SELLER, reasons: [] });
  },
});

describe("x402 check counter", () => {
  it("counts allow and deny answers per seller and day, without changing the answer", async () => {
    const store = memoryStore();
    const day1 = Date.UTC(2026, 11, 21, 10) / 1000;
    const day2 = Date.UTC(2026, 11, 22, 1) / 1000;
    const allow = countingX402Tool(fakeTool("allow"), store, () => day1);
    const deny = countingX402Tool(fakeTool("deny"), store, () => day2);
    assert.deepEqual(await allow.run({}), { decision: "allow", payTo: SELLER, reasons: [] });
    await allow.run({});
    await deny.run({});

    const res = await handleX402Count(
      new Request(`https://arlcoin.io/api/v1/checks/x402/${SELLER.toLowerCase()}`),
      store,
    );
    assert.equal(res.status, 200);
    const body = (await res.json()) as Record<string, unknown>;
    assert.equal(body.payTo, SELLER);
    assert.equal(body.total, 3);
    assert.equal(body.allowed, 2);
    assert.equal(body.denied, 1);
    assert.deepEqual(body.days, [
      { day: "2026-12-22", allowed: 0, denied: 1 },
      { day: "2026-12-21", allowed: 2, denied: 0 },
    ]);
  });

  it("counts nothing when the tool fails, and keeps answering when the count fails", async () => {
    const store = memoryStore();
    await assert.rejects(countingX402Tool(fakeTool("throw"), store).run({}), /bad input/);
    assert.equal(store.rows.size, 0);
    const broken: CountStore = {
      add: () => Promise.reject(new Error("db down")),
      days: () => Promise.resolve([]),
    };
    const r = await countingX402Tool(fakeTool("allow"), broken).run({});
    assert.equal((r as { decision: string }).decision, "allow");
  });

  it("answers an unknown seller with zero, and refuses a bad address or method", async () => {
    const store = memoryStore();
    const zero = await handleX402Count(
      new Request(`https://arlcoin.io/api/v1/checks/x402/${SELLER}`),
      store,
    );
    assert.equal(((await zero.json()) as { total: number }).total, 0);
    const bad = await handleX402Count(
      new Request("https://arlcoin.io/api/v1/checks/x402/0x1234"),
      store,
    );
    assert.equal(bad.status, 400);
    const post = await handleX402Count(
      new Request(`https://arlcoin.io/api/v1/checks/x402/${SELLER}`, { method: "POST" }),
      store,
    );
    assert.equal(post.status, 405);
  });

  it("days are UTC calendar days", () => {
    assert.equal(utcDay(Date.UTC(2026, 11, 21, 23, 59) / 1000), "2026-12-21");
    assert.equal(utcDay(Date.UTC(2026, 11, 22, 0, 0) / 1000), "2026-12-22");
  });
});
