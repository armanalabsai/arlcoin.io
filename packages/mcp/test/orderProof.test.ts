import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { describe, it } from "node:test";

import { checkOrders, orderProofTool, sameWeight } from "../src/orderProof.ts";

// The demo record of examples/order-proof, signed there by four test keys.
const demo = (name: string) =>
  JSON.parse(
    readFileSync(
      new URL(`../../../examples/order-proof/demo/${name}.json`, import.meta.url),
      "utf8",
    ),
  ) as Record<string, unknown>;
const registry = demo("registry");
const orders = demo("orders");
const copy = <T>(v: T) => JSON.parse(JSON.stringify(v)) as T;

describe("order proof", () => {
  it("reads the demo record the way the example checker does", async () => {
    const r = await checkOrders(registry, orders);
    assert.equal(r.version, "arl-order-proof-result/1");
    assert.equal(r.all_ok, false);
    assert.deepEqual(
      r.orders.map((o) => [
        o.order_id,
        o.delivery,
        o.claim,
        o.refund,
        o.findings.map((f) => f.code),
      ]),
      [
        ["A-1001", "delivered", "none", "not_requested", []],
        ["A-1002", "delivered", "none", "approve", []],
        ["A-1003", "delivered", "none", "hold", ["return_weight_mismatch"]],
        ["A-1004", "delivered", "contradicted", "not_requested", ["claim_contradicted"]],
      ],
    );
    for (const o of r.orders) assert.deepEqual(o.rejected_events, []);
  });

  it("drops an event changed after it was signed", async () => {
    const changed = copy(orders) as {
      orders: { events: { type: string; data: { weight_g: number } }[] }[];
    };
    const intake = changed.orders[2]?.events.find((e) => e.type === "return_intake");
    assert.ok(intake);
    intake.data.weight_g = 612;
    const r = await checkOrders(registry, changed);
    const o = r.orders[2];
    assert.ok(o);
    assert.equal(o.rejected_events[0]?.reason, "signature is not from the registered party key");
    assert.equal(o.findings[0]?.code, "bad_event");
    assert.equal(o.refund, "waiting");
  });

  it("refuses input it cannot read and runs as a tool", async () => {
    await assert.rejects(checkOrders({}, orders), /arl-order-registry\/1/);
    await assert.rejects(
      checkOrders(registry, { version: "arl-order-proof/1", orders: [] }),
      /between 1/,
    );
    const tool = orderProofTool();
    assert.equal(tool.name, "arl_check_order_proof");
    const r = (await tool.run({ registry, orders })) as { orders: unknown[] };
    assert.equal(r.orders.length, 4);
    assert.equal(sameWeight(612, 600), true);
    assert.equal(sameWeight(612, 141), false);
  });
});
