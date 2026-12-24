// Turn AfterShip Tracking webhooks into the delivery of an order proof record. Node only, no
// packages.
//
// AfterShip Tracking follows a parcel across carriers and sends a `tracking_update` webhook each
// time its status changes. This file maps the update whose tag is `Delivered` onto the
// `delivered` event of ../../check.mjs: the tracking number, the weight the carrier reported and
// the time of the update. Nothing here calls AfterShip or holds a key: the caller verifies the
// webhook, and the party that runs the tracking signs the event with its own key.
//
// Webhook fields and the signature header follow
// https://www.aftership.com/docs/tracking/webhook/webhook-specifications: the body carries
// `event`, `ts` (UTC Unix seconds) and `msg`, the tracking.

import { Buffer } from "node:buffer";
import { createHmac, timingSafeEqual } from "node:crypto";
import { eventMessage } from "../../check.mjs";

const isObject = (v) => v !== null && typeof v === "object" && !Array.isArray(v);
const isCount = (n) => Number.isInteger(n) && n > 0;

/** Grams in one of each unit a carrier reports a weight in. */
const GRAMS = { g: 1, kg: 1000, lb: 453.59237, oz: 28.349523125 };

/** True when `header` is the `aftership-hmac-sha256` header for this raw request body. */
export function verifyTrackingSignature(rawBody, secret, header) {
  if (typeof secret !== "string" || secret === "" || typeof header !== "string") return false;
  const mine = Buffer.from(createHmac("sha256", secret).update(rawBody).digest("base64"));
  const theirs = Buffer.from(header);
  return mine.length === theirs.length && timingSafeEqual(mine, theirs);
}

/** A `shipment_weight` ({ unit, value }) in whole grams, to the nearest gram. */
export function grams(weight) {
  if (!isObject(weight) || typeof weight.value !== "number" || !(weight.value > 0)) {
    throw new Error("the update carries no weight");
  }
  const per = GRAMS[weight.unit];
  if (!per) throw new Error(`unknown weight unit ${String(weight.unit)}`);
  const g = Math.round(weight.value * per);
  if (!isCount(g)) throw new Error("the update carries no weight");
  return g;
}

/**
 * The `delivered` event of a `tracking_update` webhook, or null while the parcel is not
 * delivered. The order id is the tracking's `order_id` (the shop's own); the time is the
 * webhook's `ts`, because the carrier's delivery time is sent without a time zone. `given` fills
 * what the update lacks: `order_id` when the tracking names no order (or the record is one line
 * of a larger order), `weight_g` when the carrier reported no weight.
 */
export function delivered(webhook, given = {}) {
  if (!isObject(webhook) || !isObject(webhook.msg)) throw new Error("webhook has no msg");
  if (webhook.event !== "tracking_update") throw new Error("not a tracking_update webhook");
  const msg = webhook.msg;
  if (msg.tag !== "Delivered") return null;
  if (!isCount(webhook.ts)) throw new Error("webhook has no ts");
  if (typeof msg.tracking_number !== "string" || msg.tracking_number === "") {
    throw new Error("the tracking has no tracking_number");
  }
  const order = given.order_id ?? msg.order_id;
  if ((typeof order !== "string" && typeof order !== "number") || String(order) === "") {
    throw new Error("the tracking names no order_id");
  }
  const weight_g = given.weight_g ?? grams(msg.shipment_weight);
  if (!isCount(weight_g)) throw new Error("the carrier's weight_g is needed");
  return {
    type: "delivered",
    order_id: String(order),
    ts: webhook.ts,
    data: { tracking: msg.tracking_number, weight_g },
  };
}

/** The event as its party signs it. `sign` is the party's own EIP-191 personal_sign. */
export function signEvent(event, party_id, sign) {
  const e = { ...event, party_id };
  return { ...e, signature: sign(eventMessage(e)) };
}
