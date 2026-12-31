// Turn WooCommerce webhooks into order proof events. Node only, no packages.
//
// A WooCommerce store sends a webhook when an order is created (topic order.created). This file
// maps it onto the `order` event of ../../check.mjs, and builds the `shipped` event from what
// the shop recorded at packing. WooCommerce itself carries no return window and no tracking
// number, serial number, measured weight or packing photo, so the shop passes those in. Nothing
// here calls the store or holds a key: the caller verifies the webhook, and the shop signs its
// own events.
//
// The signature header and the order fields follow
// https://developer.woocommerce.com/docs/apis/rest-api/v3/webhooks/ and the order resource of
// the same API (id, currency, date_created_gmt, line_items: id, sku, quantity, price).

import { Buffer } from "node:buffer";
import { createHmac, timingSafeEqual } from "node:crypto";
import { eventMessage } from "../../check.mjs";
import { minorUnits } from "../money.mjs";

export { minorUnits };

const isObject = (v) => v !== null && typeof v === "object" && !Array.isArray(v);
const isCount = (n) => Number.isInteger(n) && n > 0;
const SHA256 = /^[0-9a-f]{64}$/;

/** True when `header` is the X-WC-Webhook-Signature of this raw request body. */
export function verifyWooSignature(rawBody, secret, header) {
  if (typeof secret !== "string" || secret === "" || typeof header !== "string") return false;
  const mine = Buffer.from(createHmac("sha256", secret).update(rawBody).digest("base64"));
  const theirs = Buffer.from(header);
  return mine.length === theirs.length && timingSafeEqual(mine, theirs);
}

/** Unix seconds of a WooCommerce GMT time, which is sent without a zone. */
function gmtSeconds(value, field) {
  const text = typeof value === "string" && /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}$/.test(value);
  const ms = text ? Date.parse(`${value}Z`) : Number.NaN;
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
 * The record's order id. A record holds one product, so an order of one line is the store's
 * order id itself, and an order of several is one record per line: `<order>-<line>`.
 */
export const recordId = (order, line_item_id, lines) =>
  lines > 1 ? `${String(order)}-${String(line_item_id)}` : String(order);

/**
 * The `order` events of an order.created webhook, one per line. `policy.return_days` is the
 * shop's return window in days. `policy.unit_price` (line id -> amount) gives the unit price of
 * a line whose computed price has more decimals than the currency: nothing is rounded here.
 */
export function orderEvents(payload, policy) {
  if (!isObject(payload)) throw new Error("webhook body is not an object");
  const order = id(payload.id, "id");
  if (!isCount(policy?.return_days)) throw new Error("the shop's return_days is needed");
  const lines = (Array.isArray(payload.line_items) ? payload.line_items : []).filter(isObject);
  if (lines.length === 0) throw new Error("the order has no line");
  const ts = gmtSeconds(payload.date_created_gmt, "date_created_gmt");
  return lines.map((li) => {
    const line = id(li.id, "line id");
    if (typeof li.sku !== "string" || li.sku === "") throw new Error(`line ${line} has no sku`);
    if (!isCount(li.quantity)) throw new Error(`line ${line} has no quantity`);
    return {
      type: "order",
      order_id: recordId(order, line, lines.length),
      ts,
      data: {
        sku: li.sku,
        qty: li.quantity,
        price: minorUnits(policy.unit_price?.[line] ?? li.price, payload.currency),
        currency: payload.currency.toUpperCase(),
        return_days: policy.return_days,
        // What the buyer is charged for the whole order, on every record of it.
        ...(payload.total === undefined
          ? {}
          : { total: minorUnits(payload.total, payload.currency) }),
      },
    };
  });
}

/**
 * The `shipped` event. `at` is Unix seconds, or a WooCommerce GMT time. `packed` is what the
 * shop recorded at packing: `tracking`, `serial`, `weight_g` and `photo_sha256`. For an order
 * of several products pass `line: { line_item_id, lines }` to name the record.
 */
export function shipped(order_id, at, packed, line) {
  const order = id(order_id, "order id");
  if (!isObject(packed)) throw new Error("what the shop recorded at packing is needed");
  for (const field of ["tracking", "serial"]) {
    if (typeof packed[field] !== "string" || packed[field] === "") {
      throw new Error(`the parcel's ${field} is needed`);
    }
  }
  if (!isCount(packed.weight_g)) throw new Error("the packed parcel's measured weight_g is needed");
  if (typeof packed.photo_sha256 !== "string" || !SHA256.test(packed.photo_sha256)) {
    throw new Error("the packing photo's photo_sha256 is needed");
  }
  return {
    type: "shipped",
    order_id: line ? recordId(order, line.line_item_id, line.lines) : order,
    ts: typeof at === "number" ? at : gmtSeconds(at, "shipping time"),
    data: {
      tracking: packed.tracking,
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
