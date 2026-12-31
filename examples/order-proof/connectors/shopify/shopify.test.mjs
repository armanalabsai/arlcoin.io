// node --test shopify.test.mjs

import assert from "node:assert/strict";
import { createHash, createHmac } from "node:crypto";
import { test } from "node:test";
import { checkOrders } from "../../check.mjs";
import { KEYS, signed } from "../../make-demo.mjs";
import { minorUnits, orderEvents, shipped, signEvent, verifyShopifyHmac } from "./shopify.mjs";

const T0 = 1_796_000_000;
const DAY = 86_400;
const iso = (s) => new Date(s * 1000).toISOString().replace(".000Z", "+00:00");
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

/** An orders/create webhook, cut to the fields the mapping reads. */
const orderWebhook = (id, line_items) => ({
  id,
  name: "#1001",
  created_at: iso(T0 + 60),
  currency: "USD",
  line_items,
});
const line = (id, sku, quantity, price, more = {}) => ({
  id,
  sku,
  quantity,
  price,
  grams: 612,
  requires_shipping: true,
  ...more,
});

/** A fulfillments/create webhook, cut to the fields the mapping reads. */
const fulfillmentWebhook = (order_id, line_items) => ({
  id: 123456,
  order_id,
  status: "success",
  created_at: iso(T0 + 3600),
  tracking_company: "UPS",
  tracking_number: `TRK-${order_id}`,
  shipment_status: null,
  line_items,
});

const packed = (label) => ({ serial: "SN-48212", weight_g: 612, photo_sha256: photo(label) });
const check = (...orders) => checkOrders(registry, { version: "arl-order-proof/1", orders }).orders;

test("a Shopify order and fulfilment make a record that checks clean once delivered", () => {
  const lines = [line(14866550311766, "HEADPHONES-X2", 1, "124.50")];
  const [order] = orderEvents(orderWebhook(5820982911946, lines), { return_days: 14 });
  const ship = shipped(fulfillmentWebhook(5820982911946, lines), packed("packed"));
  const id = "5820982911946";
  const [r] = check({
    order_id: id,
    events: [
      signEvent(order, "shop-1", shop),
      signEvent(ship, "shop-1", shop),
      signed(id, "delivered", "carrier-1", T0 + 2 * DAY, { tracking: `TRK-${id}`, weight_g: 615 }),
    ],
  });
  assert.deepEqual(r.rejected_events, []);
  assert.equal(r.delivery, "delivered");
  assert.equal(r.ok, true);
});

test("the order event carries the shop's id, the time, the unit price in minor units", () => {
  const lines = [line(1, "HEADPHONES-X2", 2, "124.50")];
  assert.deepEqual(orderEvents(orderWebhook(58997314, lines), { return_days: 30 }), [
    {
      type: "order",
      order_id: "58997314",
      ts: T0 + 60,
      data: { sku: "HEADPHONES-X2", qty: 2, price: "12450", currency: "USD", return_days: 30 },
    },
  ]);
});

test("every record names the whole charge, as the shop's total_price", () => {
  const lines = [line(1, "HEADPHONES-X2", 1, "124.50"), line(2, "CASE-1", 1, "9.00")];
  const events = orderEvents(
    { ...orderWebhook(58997314, lines), total_price: "151.20" },
    { return_days: 30 },
  );
  assert.deepEqual(
    events.map((e) => e.data.total),
    ["15120", "15120"],
  );
});

test("an order of several products is one record per line, and lines that do not ship are left out", () => {
  const events = orderEvents(
    orderWebhook(58997314, [
      line(11, "HEADPHONES-X2", 1, "124.50"),
      line(12, "CASE-1", 3, "9.00"),
      line(13, "GIFT-CARD", 1, "25.00", { requires_shipping: false }),
    ]),
    { return_days: 14 },
  );
  assert.deepEqual(
    events.map((e) => [e.order_id, e.data.sku, e.data.qty, e.data.price]),
    [
      ["58997314-11", "HEADPHONES-X2", 1, "12450"],
      ["58997314-12", "CASE-1", 3, "900"],
    ],
  );
});

test("the shipped event takes the tracking number from Shopify and the rest from the packer", () => {
  const lines = [line(11, "HEADPHONES-X2", 1, "124.50")];
  assert.deepEqual(shipped(fulfillmentWebhook(58997314, lines), packed("p")), {
    type: "shipped",
    order_id: "58997314",
    ts: T0 + 3600,
    data: { tracking: "TRK-58997314", serial: "SN-48212", weight_g: 612, photo_sha256: photo("p") },
  });
  // In an order of several products the caller names the line the parcel holds.
  assert.equal(
    shipped(fulfillmentWebhook(58997314, lines), packed("p"), { line_item_id: 11, lines: 2 })
      .order_id,
    "58997314-11",
  );
});

test("amounts are converted exactly, by the currency's own number of decimals", () => {
  assert.equal(minorUnits("89.99", "USD"), "8999");
  assert.equal(minorUnits("89.9", "EUR"), "8990");
  assert.equal(minorUnits("1200", "JPY"), "1200");
  assert.equal(minorUnits("1.250", "KWD"), "1250");
  assert.equal(minorUnits("0.05", "usd"), "5");
  assert.throws(() => minorUnits("1.5", "JPY"), /more decimals/);
  assert.throws(() => minorUnits("89.999", "USD"), /more decimals/);
  assert.throws(() => minorUnits("-1.00", "USD"), /not an amount/);
  assert.throws(() => minorUnits("1e3", "USD"), /not an amount/);
});

test("what Shopify does not carry is asked for, never guessed", () => {
  const lines = [line(11, "HEADPHONES-X2", 1, "124.50")];
  assert.throws(() => orderEvents(orderWebhook(1, lines), {}), /return_days/);
  assert.throws(
    () => orderEvents(orderWebhook(1, [line(11, "", 1, "1.00")]), { return_days: 14 }),
    /no sku/,
  );
  assert.throws(() => orderEvents(orderWebhook(1, []), { return_days: 14 }), /no line that ships/);
  assert.throws(() => shipped(fulfillmentWebhook(1, lines), { serial: "S" }), /weight_g/);
  assert.throws(
    () => shipped({ ...fulfillmentWebhook(1, lines), tracking_number: null }, packed("p")),
    /no tracking_number/,
  );
});

test("an id too large for a JSON number is refused, not rounded", () => {
  const lines = [line(11, "HEADPHONES-X2", 1, "124.50")];
  // 820982911946154508 parses to another number; the caller keeps such ids as strings.
  assert.throws(
    () => orderEvents(orderWebhook(JSON.parse("820982911946154508"), lines), { return_days: 14 }),
    /lost precision/,
  );
  const [e] = orderEvents(orderWebhook("820982911946154508", lines), { return_days: 14 });
  assert.equal(e.order_id, "820982911946154508");
});

test("the webhook HMAC is checked over the raw body", () => {
  const body = JSON.stringify(orderWebhook(1, [line(11, "A", 1, "1.00")]));
  const secret = "test-client-secret";
  const good = createHmac("sha256", secret).update(body).digest("base64");
  assert.equal(verifyShopifyHmac(body, secret, good), true);
  assert.equal(verifyShopifyHmac(`${body} `, secret, good), false);
  assert.equal(verifyShopifyHmac(body, "another", good), false);
  assert.equal(verifyShopifyHmac(body, "", good), false);
  assert.equal(verifyShopifyHmac(body, secret, undefined), false);
  assert.equal(verifyShopifyHmac(body, secret, "short"), false);
});
