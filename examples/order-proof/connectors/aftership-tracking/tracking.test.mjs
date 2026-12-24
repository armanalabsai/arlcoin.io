// node --test tracking.test.mjs

import assert from "node:assert/strict";
import { createHash, createHmac } from "node:crypto";
import { test } from "node:test";
import { checkOrders } from "../../check.mjs";
import { KEYS, signed, testKey } from "../../make-demo.mjs";
import { delivered, grams, signEvent, verifyTrackingSignature } from "./tracking.mjs";

const T0 = 1_796_000_000;
const DAY = 86_400;
const photo = (label) => createHash("sha256").update(label).digest("hex");

// The tracking service states what the carrier reported; it has its own key.
const tracker = testKey("arl order-proof demo tracking service");
const registry = {
  version: "arl-order-registry/1",
  parties: [
    ...Object.entries(KEYS).map(([party_id, { role, key }]) => ({
      party_id,
      role,
      signer: key.address,
    })),
    { party_id: "tracking-1", role: "carrier", signer: tracker.address },
  ],
};

/** A tracking_update webhook as AfterShip documents it, cut to the fields the mapping reads. */
const webhook = (tag, more = {}) => ({
  event: "tracking_update",
  event_id: "94dadd60-ed26-46d0-aa52-3ced925a50ff",
  is_tracking_first_tag: true,
  ts: T0 + 2 * DAY,
  msg: {
    slug: "usps",
    tracking_number: "TRK-58997314",
    order_id: "58997314",
    order_number: "#1001",
    tag,
    shipment_delivery_date: "2026-12-01T16:53:20",
    shipment_weight: { unit: "kg", value: 0.615 },
    ...more,
  },
});

const record = (id, last) => ({
  order_id: id,
  events: [
    signed(id, "order", "shop-1", T0 + 60, {
      sku: "HEADPHONES-X2",
      qty: 1,
      price: "124500000",
      currency: "USDC",
      return_days: 14,
    }),
    signed(id, "shipped", "shop-1", T0 + 3600, {
      tracking: `TRK-${id}`,
      serial: "SN-48212",
      weight_g: 612,
      photo_sha256: photo(`packed ${id}`),
    }),
    ...last,
  ],
});
const check = (...orders) => checkOrders(registry, { version: "arl-order-proof/1", orders }).orders;

test("a Delivered update makes the delivery of the record", () => {
  const e = signEvent(delivered(webhook("Delivered")), "tracking-1", tracker.sign);
  const [r] = check(record("58997314", [e]));
  assert.deepEqual(r.rejected_events, []);
  assert.equal(r.delivery, "delivered");
  assert.equal(r.ok, true);
});

test("a not-received claim after a Delivered update is contradicted", () => {
  const id = "58997314";
  const e = signEvent(delivered(webhook("Delivered")), "tracking-1", tracker.sign);
  const claim = signed(id, "claim", "buyer-agent-1", T0 + 4 * DAY, { kind: "not_received" });
  const [r] = check(record(id, [e, claim]));
  assert.equal(r.claim, "contradicted");
});

test("the event carries the shop's order id, the webhook's UTC time and the weight in grams", () => {
  assert.deepEqual(delivered(webhook("Delivered")), {
    type: "delivered",
    order_id: "58997314",
    ts: T0 + 2 * DAY,
    data: { tracking: "TRK-58997314", weight_g: 615 },
  });
});

test("an update that is not a delivery makes no event", () => {
  for (const tag of ["InfoReceived", "InTransit", "OutForDelivery", "AttemptFail", "Exception"]) {
    assert.equal(delivered(webhook(tag)), null, tag);
  }
  assert.throws(
    () => delivered({ ...webhook("Delivered"), event: "edd_revise" }),
    /tracking_update/,
  );
});

test("weights are turned into whole grams from the unit the carrier used", () => {
  assert.equal(grams({ unit: "kg", value: 3 }), 3000);
  assert.equal(grams({ unit: "g", value: 612 }), 612);
  assert.equal(grams({ unit: "lb", value: 1 }), 454);
  assert.equal(grams({ unit: "oz", value: 16 }), 454);
  assert.throws(() => grams({ unit: "stone", value: 1 }), /unit/);
  assert.throws(() => grams({ unit: "kg", value: 0 }), /weight/);
  assert.throws(() => grams(null), /weight/);
});

test("what the update does not carry is asked for, never guessed", () => {
  // No weight from the carrier: the caller passes the carrier's own figure, or there is no event.
  const noWeight = webhook("Delivered", { shipment_weight: null });
  assert.throws(() => delivered(noWeight), /weight/);
  assert.equal(delivered(noWeight, { weight_g: 615 }).data.weight_g, 615);
  // No order id on the tracking: the caller names the record.
  const noOrder = webhook("Delivered", { order_id: null });
  assert.throws(() => delivered(noOrder), /order_id/);
  assert.equal(delivered(noOrder, { order_id: "58997314-11" }).order_id, "58997314-11");
  assert.throws(() => delivered(webhook("Delivered", { tracking_number: "" })), /tracking_number/);
  assert.throws(() => delivered({ ...webhook("Delivered"), ts: "now" }), /ts/);
});

test("the webhook signature is checked over the raw body", () => {
  const body = JSON.stringify(webhook("Delivered"));
  const secret = "test-webhook-secret";
  const good = createHmac("sha256", secret).update(body).digest("base64");
  assert.equal(verifyTrackingSignature(body, secret, good), true);
  assert.equal(verifyTrackingSignature(`${body} `, secret, good), false);
  assert.equal(verifyTrackingSignature(body, "another", good), false);
  assert.equal(verifyTrackingSignature(body, "", good), false);
  assert.equal(verifyTrackingSignature(body, secret, undefined), false);
});
