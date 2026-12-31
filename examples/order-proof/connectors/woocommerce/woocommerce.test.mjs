// node --test woocommerce.test.mjs

import assert from "node:assert/strict";
import { createHash, createHmac } from "node:crypto";
import { test } from "node:test";
import { checkOrders } from "../../check.mjs";
import { KEYS, signed } from "../../make-demo.mjs";
import { orderEvents, shipped, signEvent, verifyWooSignature } from "./woocommerce.mjs";

const T0 = 1_796_000_000;
const DAY = 86_400;
// WooCommerce sends GMT times without a zone: 2026-11-29T16:53:20.
const gmt = (s) => new Date(s * 1000).toISOString().slice(0, 19);
const photo = (label) => createHash("sha256").update(label).digest("hex");
const shop = KEYS["shop-1"].key.sign;

const registry = {
  version: "arl-order-registry/1",
  parties: Object.entries(KEYS).map(([party_id, { role, key }]) => ({
    party_id,
    role,
    signer: key.address,
  })),
};

/** An order.created webhook, cut to the fields the mapping reads. */
const orderWebhook = (id, line_items, more = {}) => ({
  id,
  status: "processing",
  currency: "EUR",
  date_created_gmt: gmt(T0 + 60),
  line_items,
  ...more,
});
const line = (id, sku, quantity, price) => ({ id, sku, quantity, price, total: "0.00" });
const packed = (label) => ({
  tracking: "TRK-727",
  serial: "SN-48212",
  weight_g: 612,
  photo_sha256: photo(label),
});
const check = (...orders) => checkOrders(registry, { version: "arl-order-proof/1", orders }).orders;

test("a WooCommerce order makes a record that checks clean once shipped and delivered", () => {
  const [order] = orderEvents(orderWebhook(727, [line(315, "HEADPHONES-X2", 1, 124.5)]), {
    return_days: 14,
  });
  const ship = shipped(727, T0 + 3600, packed("packed"));
  const [r] = check({
    order_id: "727",
    events: [
      signEvent(order, "shop-1", shop),
      signEvent(ship, "shop-1", shop),
      signed("727", "delivered", "carrier-1", T0 + 2 * DAY, { tracking: "TRK-727", weight_g: 615 }),
    ],
  });
  assert.deepEqual(r.rejected_events, []);
  assert.equal(r.delivery, "delivered");
  assert.equal(r.ok, true);
});

test("the order event carries the shop's id, the GMT time and the unit price in minor units", () => {
  assert.deepEqual(
    orderEvents(orderWebhook(727, [line(315, "HEADPHONES-X2", 2, 124.5)]), { return_days: 30 }),
    [
      {
        type: "order",
        order_id: "727",
        ts: T0 + 60,
        data: { sku: "HEADPHONES-X2", qty: 2, price: "12450", currency: "EUR", return_days: 30 },
      },
    ],
  );
});

test("an order of several products is one record per line", () => {
  const events = orderEvents(
    orderWebhook(727, [line(315, "HEADPHONES-X2", 1, "124.50"), line(316, "CASE-1", 3, 9)]),
    { return_days: 14 },
  );
  assert.deepEqual(
    events.map((e) => [e.order_id, e.data.sku, e.data.qty, e.data.price]),
    [
      ["727-315", "HEADPHONES-X2", 1, "12450"],
      ["727-316", "CASE-1", 3, "900"],
    ],
  );
  assert.equal(
    shipped(727, T0 + 3600, packed("p"), { line_item_id: 316, lines: 2 }).order_id,
    "727-316",
  );
});

test("a unit price WooCommerce computed with more decimals is given by the shop, not rounded", () => {
  const payload = orderWebhook(727, [line(315, "TRIO", 3, 16.666667)]);
  assert.throws(() => orderEvents(payload, { return_days: 14 }), /more decimals/);
  const [e] = orderEvents(payload, { return_days: 14, unit_price: { 315: "16.67" } });
  assert.equal(e.data.price, "1667");
});

test("what WooCommerce does not carry is asked for, never guessed", () => {
  const lines = [line(315, "HEADPHONES-X2", 1, 124.5)];
  assert.throws(() => orderEvents(orderWebhook(727, lines), {}), /return_days/);
  // The whole charge, with shipping and tax, as the store's total.
  const [paid] = orderEvents(orderWebhook(727, lines, { total: "151.20" }), { return_days: 14 });
  assert.equal(paid.data.total, "15120");
  assert.throws(
    () => orderEvents(orderWebhook(727, [line(315, "", 1, 1)]), { return_days: 14 }),
    /no sku/,
  );
  assert.throws(() => orderEvents(orderWebhook(727, []), { return_days: 14 }), /no line/);
  assert.throws(
    () => orderEvents(orderWebhook(727, lines, { date_created_gmt: "soon" }), { return_days: 14 }),
    /not a date/,
  );
  assert.throws(() => shipped(727, T0, { ...packed("p"), tracking: "" }), /tracking/);
  assert.throws(() => shipped(727, T0, { ...packed("p"), weight_g: 0 }), /weight_g/);
});

test("the webhook signature is checked over the raw body", () => {
  const body = JSON.stringify(orderWebhook(727, [line(315, "A", 1, 1)]));
  const secret = "test-webhook-secret";
  const good = createHmac("sha256", secret).update(body).digest("base64");
  assert.equal(verifyWooSignature(body, secret, good), true);
  assert.equal(verifyWooSignature(`${body} `, secret, good), false);
  assert.equal(verifyWooSignature(body, "another", good), false);
  assert.equal(verifyWooSignature(body, "", good), false);
  assert.equal(verifyWooSignature(body, secret, undefined), false);
});
