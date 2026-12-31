import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { describe, it } from "node:test";

import { generatePrivateKey, privateKeyToAccount } from "viem/accounts";

import { checkOrders, eventMessage, orderProofTool, sameWeight } from "../src/orderProof.ts";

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
    // A record with a finding never waits or approves by itself.
    assert.equal(o.refund, "hold");
  });

  it("flags legs signed by another buyer or merchant, and holds a refund on any finding", async () => {
    type Event = { type: string; order_id: string; party_id: string; ts: number; data: unknown };
    const other = {
      "buyer-agent-2": ["buyer", privateKeyToAccount(`0x${"11".repeat(32)}`)],
      "shop-2": ["merchant", privateKeyToAccount(`0x${"22".repeat(32)}`)],
    } as const;
    const wide = copy(registry) as { parties: unknown[] };
    for (const [party_id, [role, account]] of Object.entries(other)) {
      wide.parties.push({ party_id, role, signer: account.address });
    }
    const spliced = async (type: string, partyId: keyof typeof other) => {
      const all = copy(orders) as { orders: { order_id: string; events: Event[] }[] };
      const order = all.orders.find((o) => o.order_id === "A-1002");
      assert.ok(order);
      const i = order.events.findIndex((e) => e.type === type);
      const old = order.events[i];
      assert.ok(old);
      const e = { ...old, party_id: partyId };
      const signature = await other[partyId][1].signMessage({ message: eventMessage(e) });
      order.events[i] = { ...e, signature } as Event;
      const r = await checkOrders(wide, { version: "arl-order-proof/1", orders: [order] });
      return r.orders[0];
    };
    for (const [type, partyId] of [
      ["return_request", "buyer-agent-2"],
      ["shipped", "shop-2"],
    ] as const) {
      const o = await spliced(type, partyId);
      assert.ok(o);
      assert.deepEqual(o.rejected_events, [], type);
      assert.deepEqual(
        o.findings.map((f) => f.code),
        ["party_changed"],
        type,
      );
      assert.equal(o.refund, "hold", type);
    }
  });

  it("holds the whole charge against the buyer's total, when the mandate names one", async () => {
    const keys = { "buyer-agent-1": generatePrivateKey(), "shop-1": generatePrivateKey() };
    const roles = { "buyer-agent-1": "buyer", "shop-1": "merchant" };
    const own = {
      version: "arl-order-registry/1",
      parties: Object.entries(keys).map(([party_id, k]) => ({
        party_id,
        role: roles[party_id as keyof typeof roles],
        signer: privateKeyToAccount(k).address,
      })),
    };
    const run = async (max_total: unknown, total?: unknown) => {
      const event = async (type: string, party_id: keyof typeof keys, data: object) => {
        const e = { type, order_id: "T-1", party_id, ts: 1_800_000_000, data };
        const signature = await privateKeyToAccount(keys[party_id]).signMessage({
          message: eventMessage(e),
        });
        return { ...e, signature };
      };
      const item = { sku: "S", currency: "USD" };
      const r = await checkOrders(own, {
        version: "arl-order-proof/1",
        orders: [
          {
            order_id: "T-1",
            events: [
              await event("mandate", "buyer-agent-1", {
                ...item,
                max_qty: 1,
                max_price: "100",
                ...(max_total === undefined ? {} : { max_total }),
              }),
              await event("order", "shop-1", {
                ...item,
                qty: 1,
                price: "100",
                return_days: 14,
                ...(total === undefined ? {} : { total }),
              }),
            ],
          },
        ],
      });
      return r.orders[0]?.findings.map((f) => f.code);
    };
    assert.deepEqual(await run("120", "120"), []);
    assert.deepEqual(await run("120", "10000"), ["outside_mandate"]);
    assert.deepEqual(await run("120"), ["outside_mandate"]);
    assert.deepEqual(await run(undefined, "10000"), []);
    assert.equal((await run("120", 120))?.includes("bad_event"), true);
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
