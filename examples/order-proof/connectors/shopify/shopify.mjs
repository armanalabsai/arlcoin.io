// Turn Shopify webhooks into order proof events. Node only, no packages.
//
// A Shopify store already sends a webhook when an order is placed (orders/create) and when it
// is fulfilled (fulfillments/create). This file maps those two onto the `order` and `shipped`
// events of ../../check.mjs. What Shopify does not carry (the return window, and the serial
// number, the measured weight and the photo taken at packing) is passed in by the shop. Nothing
// here calls Shopify or holds a key: the caller verifies the webhook, and the shop signs its
// own events.
//
// Webhook fields and the HMAC follow https://shopify.dev/docs/api/webhooks and
// https://shopify.dev/docs/apps/build/webhooks/verify-deliveries.

import { Buffer } from "node:buffer";
import { createHmac, timingSafeEqual } from "node:crypto";
import { eventMessage } from "../../check.mjs";
import { minorUnits } from "../money.mjs";

export { minorUnits };

const isObject = (v) => v !== null && typeof v === "object" && !Array.isArray(v);
const isCount = (n) => Number.isInteger(n) && n > 0;
const SHA256 = /^[0-9a-f]{64}$/;

/** True when `header` is Shopify's X-Shopify-Hmac-Sha256 for this raw request body. */
export function verifyShopifyHmac(rawBody, secret, header) {
  if (typeof secret !== "string" || secret === "" || typeof header !== "string") return false;
  const mine = Buffer.from(createHmac("sha256", secret).update(rawBody).digest("base64"));
  const theirs = Buffer.from(header);
  return mine.length === theirs.length && timingSafeEqual(mine, theirs);
}

function seconds(iso, field) {
  const ms = typeof iso === "string" ? Date.parse(iso) : Number.NaN;
  if (Number.isNaN(ms)) throw new Error(`${field} is not a date`);
  return Math.floor(ms / 1000);
}

function id(value, field) {
  if ((typeof value !== "string" && typeof value !== "number") || String(value) === "") {
    throw new Error(`webhook has no ${field}`);
  }
  if (typeof value === "number" && !Number.isSafeInteger(value)) {
    throw new Error(`${field} lost precision as a JSON number: keep it as a string`);
  }
  return String(value);
}

/**
 * The record's order id. A record holds one product, so an order of one shipped line is the
 * Shopify order id itself, and an order of several is one record per line: `<order>-<line>`.
 */
export const recordId = (order, line_item_id, lines) =>
  lines > 1 ? `${String(order)}-${String(line_item_id)}` : String(order);

/**
 * The `order` events of an orders/create webhook: one per line that ships. `policy.return_days`
 * is the shop's return window in days; Shopify does not send it.
 */
export function orderEvents(payload, policy) {
  if (!isObject(payload)) throw new Error("webhook body is not an object");
  const order = id(payload.id, "id");
  if (!isCount(policy?.return_days)) throw new Error("the shop's return_days is needed");
  const lines = (Array.isArray(payload.line_items) ? payload.line_items : []).filter(
    (li) => isObject(li) && li.requires_shipping !== false,
  );
  if (lines.length === 0) throw new Error("the order has no line that ships");
  const ts = seconds(payload.created_at, "created_at");
  return lines.map((li) => {
    if (typeof li.sku !== "string" || li.sku === "") {
      throw new Error(`line ${String(li.id)} has no sku`);
    }
    if (!isCount(li.quantity)) throw new Error(`line ${String(li.id)} has no quantity`);
    return {
      type: "order",
      order_id: recordId(order, id(li.id, "line id"), lines.length),
      ts,
      data: {
        sku: li.sku,
        qty: li.quantity,
        price: minorUnits(li.price, payload.currency),
        currency: payload.currency.toUpperCase(),
        return_days: policy.return_days,
        // What the buyer is charged for the whole order, on every record of it.
        ...(payload.total_price === undefined
          ? {}
          : { total: minorUnits(payload.total_price, payload.currency) }),
      },
    };
  });
}

/**
 * The `shipped` event of a fulfillments/create webhook. Shopify sends the tracking number;
 * `packed` is what the shop recorded at packing: `serial`, `weight_g` and `photo_sha256`.
 * For an order of several products pass `line: { line_item_id, lines }` to name the record.
 */
export function shipped(payload, packed, line) {
  if (!isObject(payload)) throw new Error("webhook body is not an object");
  const order = id(payload.order_id, "order_id");
  if (typeof payload.tracking_number !== "string" || payload.tracking_number === "") {
    throw new Error("fulfilment has no tracking_number");
  }
  if (!isObject(packed) || typeof packed.serial !== "string" || packed.serial === "") {
    throw new Error("the packed item's serial is needed");
  }
  if (!isCount(packed.weight_g)) throw new Error("the packed parcel's measured weight_g is needed");
  if (typeof packed.photo_sha256 !== "string" || !SHA256.test(packed.photo_sha256)) {
    throw new Error("the packing photo's photo_sha256 is needed");
  }
  return {
    type: "shipped",
    order_id: line ? recordId(order, line.line_item_id, line.lines) : order,
    ts: seconds(payload.created_at, "created_at"),
    data: {
      tracking: payload.tracking_number,
      serial: packed.serial,
      weight_g: packed.weight_g,
      photo_sha256: packed.photo_sha256,
    },
  };
}

/** The event as its party signs it. `sign` is the party's own EIP-191 personal_sign. */
export function signEvent(event, party_id, sign) {
  const e = { ...event, party_id };
  return { ...e, signature: sign(eventMessage(e)) };
}
