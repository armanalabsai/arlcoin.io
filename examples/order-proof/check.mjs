// Check the record of an online order from the first instruction to the last return scan.
// Node only, no packages.
//
// An order leaves a trail written by different parties: the buyer (or the buyer's AI agent) says
// what may be bought, the merchant confirms and ships, the carrier delivers, and if the item
// comes back the carrier and the warehouse record what arrived. Each party signs its own events
// with its own key. ARL validators read the trail and answer the questions a dispute turns on:
//   - was the order inside what the buyer allowed (item, quantity, price ceiling),
//   - did the carrier take over the parcel the merchant packed, and deliver it,
//   - is a "never arrived" claim contradicted by the carrier's delivery record,
//   - does a returned parcel match the one that was sent: weight (an empty box is lighter),
//     serial number (a different item) and condition (a used item), inside the return window.
//
//   node check.mjs <registry.json> <orders.json> <result.json>
//
// Exit 0 when no order has a finding, 1 when one has, 2 on malformed input.

import console from "node:console";
import { createHash } from "node:crypto";
import { readFileSync, writeFileSync } from "node:fs";
import process from "node:process";
import { pathToFileURL } from "node:url";
import { canonicalJson, recoverPersonalSign } from "../partners/fizzl-guard/check.mjs";

const ADDRESS = /^0x[0-9a-fA-F]{40}$/;
const SHA256 = /^[0-9a-f]{64}$/;
const DAY = 86_400;

/** Which role may write which event. */
export const WRITERS = {
  mandate: "buyer",
  order: "merchant",
  shipped: "merchant",
  delivered: "carrier",
  claim: "buyer",
  return_request: "buyer",
  return_scan: "carrier",
  return_intake: "warehouse",
};

const sha256 = (s) => createHash("sha256").update(s).digest("hex");
const isObject = (v) => v !== null && typeof v === "object" && !Array.isArray(v);
const lower = (s) => String(s).toLowerCase();
const isCount = (n) => Number.isInteger(n) && n > 0;
const isMoney = (s) => typeof s === "string" && /^[0-9]{1,30}$/.test(s);

/** Two weights agree when they differ by at most 20 g or 3 % of the first, whichever is more. */
export const sameWeight = (a, b) => Math.abs(a - b) <= Math.max(20, Math.round(a * 0.03));

/** The exact message a party signs for one event. */
/** The events one and the same party signs through an order, by role. */
const ONE_PARTY = [
  ["buyer", ["mandate", "claim", "return_request"]],
  ["merchant", ["order", "shipped"]],
];

export const eventMessage = (e) =>
  canonicalJson({
    data: e.data,
    order_id: e.order_id,
    party_id: e.party_id,
    ts: e.ts,
    type: e.type,
  });

function validateRegistry(reg) {
  if (!isObject(reg) || reg.version !== "arl-order-registry/1") throw new Error("unknown registry");
  if (!Array.isArray(reg.parties) || reg.parties.length === 0) {
    throw new Error("registry lists no parties");
  }
  const ids = new Set();
  for (const p of reg.parties) {
    if (!isObject(p) || typeof p.party_id !== "string" || ids.has(p.party_id)) {
      throw new Error("party ids must be unique strings");
    }
    if (!ADDRESS.test(p.signer)) throw new Error(`bad signer for ${p.party_id}`);
    if (!["buyer", "merchant", "carrier", "warehouse"].includes(p.role)) {
      throw new Error(`unknown role for ${p.party_id}`);
    }
    ids.add(p.party_id);
  }
}

/** Why one event's data is malformed, or null. */
function dataProblem(type, d) {
  if (!isObject(d)) return "data is not an object";
  const text = (k) => typeof d[k] === "string" && d[k] !== "";
  const total = (k) => d[k] === undefined || isMoney(d[k]);
  switch (type) {
    case "mandate":
      return text("sku") &&
        isCount(d.max_qty) &&
        isMoney(d.max_price) &&
        text("currency") &&
        total("max_total")
        ? null
        : "mandate needs sku, max_qty, max_price, currency (and max_total, if given, in minor units)";
    case "order":
      return text("sku") &&
        isCount(d.qty) &&
        isMoney(d.price) &&
        text("currency") &&
        isCount(d.return_days) &&
        total("total")
        ? null
        : "order needs sku, qty, price, currency, return_days (and total, if given, in minor units)";
    case "shipped":
      return text("tracking") &&
        text("serial") &&
        isCount(d.weight_g) &&
        SHA256.test(d.photo_sha256)
        ? null
        : "shipped needs tracking, serial, weight_g, photo_sha256";
    case "delivered":
      return text("tracking") && isCount(d.weight_g) ? null : "delivered needs tracking, weight_g";
    case "claim":
      return d.kind === "not_received" ? null : "only a not_received claim is checked";
    case "return_request":
      return text("reason") ? null : "return_request needs a reason";
    case "return_scan":
      return text("tracking") && isCount(d.weight_g)
        ? null
        : "return_scan needs tracking, weight_g";
    case "return_intake":
      return text("serial") &&
        isCount(d.weight_g) &&
        ["unused", "used", "damaged"].includes(d.condition) &&
        SHA256.test(d.photo_sha256)
        ? null
        : "return_intake needs serial, weight_g, condition, photo_sha256";
    default:
      return "unknown event type";
  }
}

/** Checks one order's trail. Events that fail their own check are listed and then ignored. */
export function checkOrder(parties, order) {
  const findings = [];
  const rejected = [];
  const find = (code, reason) => findings.push({ code, reason });
  const seen = new Map();
  let lastTs = -Infinity;

  for (const [i, e] of order.events.entries()) {
    const drop = (reason) => rejected.push({ index: i, type: e?.type ?? null, reason });
    if (!isObject(e)) drop("not an object");
    else if (e.order_id !== order.order_id) drop("event belongs to another order");
    else if (!Object.hasOwn(WRITERS, e.type)) drop("unknown event type");
    else if (!Number.isInteger(e.ts)) drop("bad ts");
    else {
      const p = parties.get(e.party_id);
      const problem = dataProblem(e.type, e.data);
      const signer = p ? recoverPersonalSign(eventMessage(e), e.signature) : null;
      if (!p) drop("party not in the registry");
      else if (p.role !== WRITERS[e.type]) drop(`a ${p.role} cannot write ${e.type}`);
      else if (problem) drop(problem);
      else if (!signer || lower(signer) !== lower(p.signer)) {
        drop("signature is not from the registered party key");
      } else if (e.ts < lastTs) drop("event is older than the one before it");
      else if (seen.has(e.type)) drop("a second event of this type");
      else {
        seen.set(e.type, e);
        lastTs = e.ts;
      }
    }
  }
  if (rejected.length > 0)
    find("bad_event", `${rejected.length} event(s) did not pass their own check`);

  // One buyer and one merchant act through the whole order. A registry holds many of each, and
  // each passes the role check, so the legs are also held against each other. The carrier that
  // brings a return back may be another one, so carriers are not compared.
  for (const [role, types] of ONE_PARTY) {
    const ids = new Set(types.flatMap((t) => (seen.has(t) ? [seen.get(t).party_id] : [])));
    if (ids.size > 1)
      find("party_changed", `the ${role}'s events are signed by more than one ${role}`);
  }

  const at = (type) => seen.get(type)?.data;
  const mandate = at("mandate");
  const placed = at("order");
  const shipped = at("shipped");
  const delivered = at("delivered");

  // 1. The order against what the buyer allowed.
  let mandateState = "no_mandate";
  if (!placed) find("no_order", "no order signed by the merchant");
  else if (mandate) {
    const inside =
      placed.sku === mandate.sku &&
      placed.currency === mandate.currency &&
      placed.qty <= mandate.max_qty &&
      BigInt(placed.price) <= BigInt(mandate.max_price) &&
      // The whole charge, with shipping, fees and tax: a mandate that names a total is not met by
      // an order that does not (security report 2026-12-31).
      (mandate.max_total === undefined ||
        (placed.total !== undefined && BigInt(placed.total) <= BigInt(mandate.max_total)));
    mandateState = inside ? "inside" : "outside";
    if (!inside) find("outside_mandate", "the order is outside what the buyer allowed");
  }

  // 2. Shipping and delivery.
  let delivery = "not_shipped";
  if (shipped) {
    delivery = "in_transit";
    if (delivered) {
      if (delivered.tracking !== shipped.tracking) {
        find("tracking_mismatch", "the carrier delivered a parcel with another tracking number");
      } else if (!sameWeight(shipped.weight_g, delivered.weight_g)) {
        delivery = "delivered";
        find(
          "weight_changed_in_transit",
          "the delivered parcel does not weigh what the merchant packed",
        );
      } else delivery = "delivered";
    }
  } else if (delivered) find("no_shipment", "a delivery without a shipment signed by the merchant");

  // 3. A "never arrived" claim.
  let claim = "none";
  if (seen.has("claim")) {
    claim = delivery === "delivered" ? "contradicted" : "supported";
    find(
      delivery === "delivered" ? "claim_contradicted" : "claim_supported",
      delivery === "delivered"
        ? "not-received claim, but the carrier signed the delivery"
        : "not-received claim, and no carrier delivery on record",
    );
  }

  // 4. A return: the parcel that came back against the one that was sent.
  let refund = "not_requested";
  const request = seen.get("return_request");
  if (request) {
    const scan = at("return_scan");
    const intake = at("return_intake");
    if (delivery !== "delivered")
      find("return_without_delivery", "a return of a parcel never delivered");
    else if (request.ts - seen.get("delivered").ts > placed.return_days * DAY) {
      find("return_late", `return asked for after the ${placed.return_days}-day window`);
    }
    // A refund is approved, or waited for, only on a record with no finding at all: a finding
    // from before the return (an order outside the mandate, a dropped event) holds it too.
    if (!scan || !intake) refund = findings.length > 0 ? "hold" : "waiting";
    else {
      if (
        !sameWeight(shipped?.weight_g ?? 0, scan.weight_g) ||
        !sameWeight(scan.weight_g, intake.weight_g)
      ) {
        find(
          "return_weight_mismatch",
          "the returned parcel does not weigh what was sent (empty or swapped box)",
        );
      }
      if (intake.serial !== shipped?.serial)
        find("return_serial_mismatch", "a different item came back");
      if (intake.condition !== "unused")
        find("return_condition", `the item came back ${intake.condition}`);
      refund = findings.length > 0 ? "hold" : "approve";
    }
  }

  return {
    order_id: order.order_id,
    events_sha256: sha256(canonicalJson(order.events)),
    mandate: mandateState,
    delivery,
    claim,
    refund,
    findings,
    rejected_events: rejected,
    ok: findings.length === 0,
  };
}

export function checkOrders(registry, orders) {
  validateRegistry(registry);
  if (
    !isObject(orders) ||
    orders.version !== "arl-order-proof/1" ||
    !Array.isArray(orders.orders)
  ) {
    throw new Error("unknown orders file");
  }
  const parties = new Map(registry.parties.map((p) => [p.party_id, p]));
  const ids = new Set();
  const results = orders.orders.map((o) => {
    if (
      !isObject(o) ||
      typeof o.order_id !== "string" ||
      o.order_id === "" ||
      ids.has(o.order_id)
    ) {
      throw new Error("order ids must be unique strings");
    }
    if (!Array.isArray(o.events) || o.events.length === 0)
      throw new Error(`no events for ${o.order_id}`);
    ids.add(o.order_id);
    return checkOrder(parties, o);
  });
  return {
    version: "arl-order-proof-result/1",
    registry_sha256: sha256(canonicalJson(registry)),
    orders_sha256: sha256(canonicalJson(orders)),
    orders: results,
    all_ok: results.length > 0 && results.every((r) => r.ok),
  };
}

function main(argv) {
  if (argv.length !== 3) {
    console.error("usage: node check.mjs <registry.json> <orders.json> <result.json>");
    return 2;
  }
  let result;
  try {
    const [reg, ord] = argv.slice(0, 2).map((p) => JSON.parse(readFileSync(p, "utf8")));
    result = checkOrders(reg, ord);
  } catch (e) {
    console.error(`bad input: ${e.message}`);
    return 2;
  }
  writeFileSync(argv[2], `${JSON.stringify(result, null, 2)}\n`);
  console.log(
    JSON.stringify({
      all_ok: result.all_ok,
      orders: result.orders.map((r) => ({
        order_id: r.order_id,
        delivery: r.delivery,
        claim: r.claim,
        refund: r.refund,
        findings: r.findings.map((f) => f.code),
      })),
    }),
  );
  return result.all_ok ? 0 : 1;
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  process.exitCode = main(process.argv.slice(2));
}
