import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { describe, it } from "node:test";
import { URL } from "node:url";
import { checkOrders, eventMessage, sameWeight } from "./check.mjs";
import { demo, signed, testKey } from "./make-demo.mjs";

const load = (p) => JSON.parse(readFileSync(new URL(p, import.meta.url), "utf8"));
const registry = load("./demo/registry.json");
const orders = load("./demo/orders.json");
const copy = (v) => JSON.parse(JSON.stringify(v));
const codes = (r) => r.findings.map((f) => f.code);
/** The result for one order, after `change` edited its events. */
function one(id, change = () => {}) {
  const o = copy(orders.orders.find((x) => x.order_id === id));
  change(o.events);
  return checkOrders(registry, { version: "arl-order-proof/1", orders: [o] }).orders[0];
}
const eventOf = (events, type) => events.find((e) => e.type === type);
const T = (events, type) => eventOf(events, type).ts;

describe("order proof check", () => {
  it("the committed demo is what make-demo.mjs writes", () => {
    assert.deepEqual(demo(), { registry, orders });
  });

  it("reads the four demo orders", () => {
    const r = checkOrders(registry, orders);
    assert.equal(r.all_ok, false);
    assert.deepEqual(
      r.orders.map((o) => [o.order_id, o.mandate, o.delivery, o.claim, o.refund, codes(o)]),
      [
        ["A-1001", "inside", "delivered", "none", "not_requested", []],
        ["A-1002", "inside", "delivered", "none", "approve", []],
        ["A-1003", "inside", "delivered", "none", "hold", ["return_weight_mismatch"]],
        ["A-1004", "inside", "delivered", "contradicted", "not_requested", ["claim_contradicted"]],
      ],
    );
  });

  it("supports a not-received claim when the carrier never signed a delivery", () => {
    const r = one("A-1004", (ev) => ev.splice(ev.indexOf(eventOf(ev, "delivered")), 1));
    assert.equal(r.delivery, "in_transit");
    assert.equal(r.claim, "supported");
  });

  it("holds the refund when a different item comes back", () => {
    const r = one("A-1002", (ev) => {
      const old = eventOf(ev, "return_intake");
      ev[ev.indexOf(old)] = signed("A-1002", "return_intake", "warehouse-1", old.ts, {
        ...old.data,
        serial: "SN-00000",
      });
    });
    assert.equal(r.refund, "hold");
    assert.deepEqual(codes(r), ["return_serial_mismatch"]);
  });

  it("holds the refund when the item comes back used", () => {
    const r = one("A-1002", (ev) => {
      const old = eventOf(ev, "return_intake");
      ev[ev.indexOf(old)] = signed("A-1002", "return_intake", "warehouse-1", old.ts, {
        ...old.data,
        condition: "used",
      });
    });
    assert.deepEqual([r.refund, codes(r)], ["hold", ["return_condition"]]);
  });

  it("holds the refund when the return is asked for after the window", () => {
    const r = one("A-1002", (ev) => {
      const late = T(ev, "delivered") + 15 * 86_400;
      for (const [type, party, plus] of [
        ["return_request", "buyer-agent-1", 0],
        ["return_scan", "carrier-1", 3600],
        ["return_intake", "warehouse-1", 7200],
      ]) {
        const old = eventOf(ev, type);
        ev[ev.indexOf(old)] = signed("A-1002", type, party, late + plus, old.data);
      }
    });
    assert.deepEqual([r.refund, codes(r)], ["hold", ["return_late"]]);
  });

  it("waits while the parcel is still on its way back", () => {
    const r = one("A-1002", (ev) => ev.splice(-2, 2));
    assert.deepEqual([r.refund, r.ok], ["waiting", true]);
  });

  it("flags an order above the buyer's price ceiling", () => {
    const r = one("A-1001", (ev) => {
      const old = eventOf(ev, "order");
      ev[ev.indexOf(old)] = signed("A-1001", "order", "shop-1", old.ts, {
        ...old.data,
        price: "130000000",
      });
    });
    assert.equal(r.mandate, "outside");
    assert.deepEqual(codes(r), ["outside_mandate"]);
  });

  // Report 2026-12-31: only the unit price was compared, so shipping, fees or tax could multiply
  // the charge while the order stayed inside what the buyer allowed.
  it("holds the whole charge against the buyer's total, when the mandate names one", () => {
    const run = (max_total, total) =>
      one("A-1001", (ev) => {
        for (const [type, party, extra] of [
          ["mandate", "buyer-agent-1", { max_total }],
          ["order", "shop-1", total === undefined ? {} : { total }],
        ]) {
          const old = eventOf(ev, type);
          ev[ev.indexOf(old)] = signed("A-1001", type, party, old.ts, { ...old.data, ...extra });
        }
      });
    assert.deepEqual(codes(run("135000000", "135000000")), []);
    assert.deepEqual(codes(run("135000000", "135000001")), ["outside_mandate"]);
    assert.deepEqual(codes(run("135000000")), ["outside_mandate"]);
    assert.deepEqual(codes(run("135000000", "1.5")).includes("bad_event"), true);
  });

  it("flags a parcel that lost weight between the shop and the door", () => {
    const r = one("A-1001", (ev) => {
      const old = eventOf(ev, "delivered");
      ev[ev.indexOf(old)] = signed("A-1001", "delivered", "carrier-1", old.ts, {
        ...old.data,
        weight_g: 300,
      });
    });
    assert.deepEqual(codes(r), ["weight_changed_in_transit"]);
  });

  it("drops an event changed after signing", () => {
    const r = one("A-1003", (ev) => {
      eventOf(ev, "return_scan").data.weight_g = 612;
    });
    assert.equal(r.rejected_events[0].reason, "signature is not from the registered party key");
    // A record with a finding never waits or approves by itself: a person looks at it.
    assert.equal(r.refund, "hold");
    assert.deepEqual(codes(r), ["bad_event"]);
  });

  it("drops a delivery the merchant signed in the carrier's place", () => {
    const r = one("A-1004", (ev) => {
      const old = eventOf(ev, "delivered");
      ev[ev.indexOf(old)] = signed("A-1004", "delivered", "shop-1", old.ts, old.data);
    });
    assert.equal(r.rejected_events[0].reason, "a merchant cannot write delivered");
    assert.equal(r.claim, "supported");
  });

  it("drops an event copied from another order and a repeated event", () => {
    const other = orders.orders[0].events[3];
    const r = one("A-1004", (ev) => {
      ev.push(copy(other), copy(eventOf(ev, "claim")));
    });
    assert.deepEqual(
      r.rejected_events.map((x) => x.reason),
      ["event belongs to another order", "a second event of this type"],
    );
  });

  it("compares weights with a tolerance of 20 g or 3 %", () => {
    assert.equal(sameWeight(612, 630), true);
    assert.equal(sameWeight(612, 640), false);
    assert.equal(sameWeight(5000, 5140), true);
    assert.equal(sameWeight(5000, 5160), false);
  });

  it("refuses a malformed registry or orders file", () => {
    assert.throws(() => checkOrders({ version: "x" }, orders), /unknown registry/);
    assert.throws(() => checkOrders(registry, { version: "x" }), /unknown orders file/);
    const twice = copy(orders);
    twice.orders[1].order_id = "A-1001";
    assert.throws(() => checkOrders(registry, twice), /unique/);
  });

  it("holds the refund of a clean return when the record has a finding from before it", () => {
    const r = one("A-1002", (ev) => {
      const old = eventOf(ev, "order");
      ev[ev.indexOf(old)] = signed("A-1002", "order", "shop-1", old.ts, {
        ...old.data,
        price: "130000000",
      });
    });
    assert.deepEqual([r.refund, codes(r)], ["hold", ["outside_mandate"]]);
  });

  it("flags an order whose legs are signed by different buyers or different merchants", () => {
    // A marketplace registry holds many buyers and merchants: each passes the role check.
    const others = {
      "buyer-agent-2": { role: "buyer", key: testKey("another buyer") },
      "shop-2": { role: "merchant", key: testKey("another merchant") },
    };
    const wide = copy(registry);
    for (const [party_id, o] of Object.entries(others)) {
      wide.parties.push({ party_id, role: o.role, signer: o.key.address });
    }
    const by = (partyId, old) => {
      const e = {
        type: old.type,
        order_id: old.order_id,
        party_id: partyId,
        ts: old.ts,
        data: old.data,
      };
      return { ...e, signature: others[partyId].key.sign(eventMessage(e)) };
    };
    const run = (type, partyId) => {
      const o = copy(orders.orders.find((x) => x.order_id === "A-1002"));
      const old = eventOf(o.events, type);
      o.events[o.events.indexOf(old)] = by(partyId, old);
      return checkOrders(wide, { version: "arl-order-proof/1", orders: [o] }).orders[0];
    };
    for (const [type, partyId] of [
      ["return_request", "buyer-agent-2"],
      ["shipped", "shop-2"],
    ]) {
      const r = run(type, partyId);
      assert.deepEqual(r.rejected_events, [], type);
      assert.deepEqual([codes(r), r.refund, r.ok], [["party_changed"], "hold", false], type);
    }
  });
});
