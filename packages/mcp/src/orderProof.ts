// Order proof: check the signed record of an online order, from the buyer's instruction to the
// last return scan (record format and demo in examples/order-proof). The buyer, the merchant,
// the carrier and the warehouse each sign their own events (EIP-191 over canonical JSON). This
// tool reads the record and answers what a dispute turns on: was the order inside what the buyer
// allowed, was the parcel delivered, is a not-received claim contradicted, and does a returned
// parcel match the one that was sent. Offline: it calls nobody, pays nothing and holds no key.

import { recoverMessageAddress } from "viem";

import type { Tool } from "./server.ts";

const ADDRESS = /^0x[0-9a-fA-F]{40}$/;
const SHA256 = /^[0-9a-f]{64}$/;
const SIGNATURE = /^0x[0-9a-fA-F]{130}$/;
const DAY = 86_400;
export const MAX_ORDERS = 50;
export const MAX_EVENTS = 20;

type Role = "buyer" | "merchant" | "carrier" | "warehouse";
type Json = Record<string, unknown>;

/** Which role may write which event. */
export const WRITERS: Readonly<Record<string, Role>> = {
  mandate: "buyer",
  order: "merchant",
  shipped: "merchant",
  delivered: "carrier",
  claim: "buyer",
  return_request: "buyer",
  return_scan: "carrier",
  return_intake: "warehouse",
};

/** The events one and the same party signs through an order, by role. */
const ONE_PARTY: readonly (readonly [Role, readonly string[]])[] = [
  ["buyer", ["mandate", "claim", "return_request"]],
  ["merchant", ["order", "shipped"]],
];

interface Party {
  readonly party_id: string;
  readonly role: Role;
  readonly signer: string;
}

export interface OrderFinding {
  readonly code: string;
  readonly reason: string;
}

export interface OrderResult {
  readonly order_id: string;
  readonly events_sha256: string;
  readonly mandate: "inside" | "outside" | "no_mandate";
  readonly delivery: "not_shipped" | "in_transit" | "delivered";
  readonly claim: "none" | "supported" | "contradicted";
  readonly refund: "not_requested" | "waiting" | "approve" | "hold";
  readonly findings: readonly OrderFinding[];
  readonly rejected_events: readonly {
    readonly index: number;
    readonly type: string | null;
    readonly reason: string;
  }[];
  readonly ok: boolean;
}

export class OrderProofInputError extends Error {
  override name = "ToolInputError";
}

/**
 * JSON with sorted keys, no whitespace and non-ASCII characters escaped: the bytes a party signs.
 * The same form as examples/order-proof, so a record signed there checks here.
 */
export function canonicalJson(value: unknown): string {
  const ascii = (s: string) =>
    JSON.stringify(s).replace(
      /[\u007f-\uffff]/g,
      (c) => `\\u${c.charCodeAt(0).toString(16).padStart(4, "0")}`,
    );
  const walk = (v: unknown): string | undefined => {
    if (v === undefined) return undefined;
    if (v === null || typeof v !== "object") {
      return typeof v === "string" ? ascii(v) : JSON.stringify(v);
    }
    if (Array.isArray(v)) return `[${v.map((x) => walk(x) ?? "null").join(",")}]`;
    const o = v as Json;
    const parts = Object.keys(o)
      .sort()
      .flatMap((k) => {
        const inner = walk(o[k]);
        return inner === undefined ? [] : [`${ascii(k)}:${inner}`];
      });
    return `{${parts.join(",")}}`;
  };
  return walk(value) ?? "null";
}

const enc = new TextEncoder();
async function sha256Hex(text: string): Promise<string> {
  const bytes = new Uint8Array(await crypto.subtle.digest("SHA-256", enc.encode(text)));
  return [...bytes].map((b) => b.toString(16).padStart(2, "0")).join("");
}

const isObject = (v: unknown): v is Json =>
  v !== null && typeof v === "object" && !Array.isArray(v);
const isCount = (n: unknown): n is number => Number.isInteger(n) && (n as number) > 0;
const isMoney = (s: unknown): s is string => typeof s === "string" && /^[0-9]{1,30}$/.test(s);

/** Two weights agree when they differ by at most 20 g or 3 % of the first, whichever is more. */
export const sameWeight = (a: number, b: number): boolean =>
  Math.abs(a - b) <= Math.max(20, Math.round(a * 0.03));

/** The exact message a party signs for one event. */
export const eventMessage = (e: Json): string =>
  canonicalJson({
    data: e.data,
    order_id: e.order_id,
    party_id: e.party_id,
    ts: e.ts,
    type: e.type,
  });

async function signerOf(e: Json): Promise<string | null> {
  if (typeof e.signature !== "string" || !SIGNATURE.test(e.signature)) return null;
  try {
    return await recoverMessageAddress({
      message: eventMessage(e),
      signature: e.signature as `0x${string}`,
    });
  } catch {
    return null;
  }
}

function readRegistry(reg: unknown): Map<string, Party> {
  if (!isObject(reg) || reg.version !== "arl-order-registry/1") {
    throw new OrderProofInputError("registry must be an arl-order-registry/1 object");
  }
  if (!Array.isArray(reg.parties) || reg.parties.length === 0) {
    throw new OrderProofInputError("registry lists no parties");
  }
  const parties = new Map<string, Party>();
  for (const p of reg.parties as unknown[]) {
    if (!isObject(p) || typeof p.party_id !== "string" || parties.has(p.party_id)) {
      throw new OrderProofInputError("party ids must be unique strings");
    }
    if (typeof p.signer !== "string" || !ADDRESS.test(p.signer)) {
      throw new OrderProofInputError(`bad signer for ${p.party_id}`);
    }
    if (!["buyer", "merchant", "carrier", "warehouse"].includes(p.role as string)) {
      throw new OrderProofInputError(`unknown role for ${p.party_id}`);
    }
    parties.set(p.party_id, { party_id: p.party_id, role: p.role as Role, signer: p.signer });
  }
  return parties;
}

/** Why one event's data is malformed, or null. */
function dataProblem(type: string, d: unknown): string | null {
  if (!isObject(d)) return "data is not an object";
  const text = (k: string) => typeof d[k] === "string" && d[k] !== "";
  const hash = (k: string) => typeof d[k] === "string" && SHA256.test(d[k]);
  const total = (k: string) => d[k] === undefined || isMoney(d[k]);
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
      return text("tracking") && text("serial") && isCount(d.weight_g) && hash("photo_sha256")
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
        ["unused", "used", "damaged"].includes(d.condition as string) &&
        hash("photo_sha256")
        ? null
        : "return_intake needs serial, weight_g, condition, photo_sha256";
    default:
      return "unknown event type";
  }
}

/** Checks one order's record. Events that fail their own check are listed and then ignored. */
export async function checkOrder(
  parties: ReadonlyMap<string, Party>,
  order: { readonly order_id: string; readonly events: readonly unknown[] },
): Promise<OrderResult> {
  const findings: OrderFinding[] = [];
  const rejected: { index: number; type: string | null; reason: string }[] = [];
  const find = (code: string, reason: string) => findings.push({ code, reason });
  const seen = new Map<string, Json>();
  let lastTs = -Infinity;

  for (const [index, e] of order.events.entries()) {
    const type = isObject(e) && typeof e.type === "string" ? e.type : null;
    const drop = (reason: string) => rejected.push({ index, type, reason });
    if (!isObject(e)) drop("not an object");
    else if (e.order_id !== order.order_id) drop("event belongs to another order");
    else if (type === null || !Object.hasOwn(WRITERS, type)) drop("unknown event type");
    else if (!Number.isInteger(e.ts)) drop("bad ts");
    else {
      const p = typeof e.party_id === "string" ? parties.get(e.party_id) : undefined;
      const problem = dataProblem(type, e.data);
      if (!p) drop("party not in the registry");
      else if (p.role !== WRITERS[type]) drop(`a ${p.role} cannot write ${type}`);
      else if (problem) drop(problem);
      else {
        const signer = await signerOf(e);
        if (!signer || signer.toLowerCase() !== p.signer.toLowerCase()) {
          drop("signature is not from the registered party key");
        } else if ((e.ts as number) < lastTs) drop("event is older than the one before it");
        else if (seen.has(type)) drop("a second event of this type");
        else {
          seen.set(type, e);
          lastTs = e.ts as number;
        }
      }
    }
  }
  if (rejected.length > 0) {
    find("bad_event", `${String(rejected.length)} event(s) did not pass their own check`);
  }

  // One buyer and one merchant act through the whole order. A registry holds many of each, and
  // each passes the role check, so the legs are also held against each other. The carrier that
  // brings a return back may be another one, so carriers are not compared.
  for (const [role, types] of ONE_PARTY) {
    const ids = new Set(types.flatMap((t) => (seen.has(t) ? [seen.get(t)?.party_id] : [])));
    if (ids.size > 1) {
      find("party_changed", `the ${role}'s events are signed by more than one ${role}`);
    }
  }

  const at = (type: string) => seen.get(type)?.data as Json | undefined;
  const mandate = at("mandate");
  const placed = at("order");
  const shipped = at("shipped");
  const delivered = at("delivered");

  // 1. The order against what the buyer allowed.
  let mandateState: OrderResult["mandate"] = "no_mandate";
  if (!placed) find("no_order", "no order signed by the merchant");
  else if (mandate) {
    const inside =
      placed.sku === mandate.sku &&
      placed.currency === mandate.currency &&
      (placed.qty as number) <= (mandate.max_qty as number) &&
      BigInt(placed.price as string) <= BigInt(mandate.max_price as string) &&
      // The whole charge, with shipping, fees and tax: a mandate that names a total is not met by
      // an order that does not (security report 2026-12-31).
      (mandate.max_total === undefined ||
        (placed.total !== undefined &&
          BigInt(placed.total as string) <= BigInt(mandate.max_total as string)));
    mandateState = inside ? "inside" : "outside";
    if (!inside) find("outside_mandate", "the order is outside what the buyer allowed");
  }

  // 2. Shipping and delivery.
  let delivery: OrderResult["delivery"] = "not_shipped";
  if (shipped) {
    delivery = "in_transit";
    if (delivered) {
      if (delivered.tracking !== shipped.tracking) {
        find("tracking_mismatch", "the carrier delivered a parcel with another tracking number");
      } else {
        delivery = "delivered";
        if (!sameWeight(shipped.weight_g as number, delivered.weight_g as number)) {
          find(
            "weight_changed_in_transit",
            "the delivered parcel does not weigh what the merchant packed",
          );
        }
      }
    }
  } else if (delivered) find("no_shipment", "a delivery without a shipment signed by the merchant");

  // 3. A "never arrived" claim.
  let claim: OrderResult["claim"] = "none";
  if (seen.has("claim")) {
    const arrived = delivery === "delivered";
    claim = arrived ? "contradicted" : "supported";
    find(
      arrived ? "claim_contradicted" : "claim_supported",
      arrived
        ? "not-received claim, but the carrier signed the delivery"
        : "not-received claim, and no carrier delivery on record",
    );
  }

  // 4. A return: the parcel that came back against the one that was sent.
  let refund: OrderResult["refund"] = "not_requested";
  const request = seen.get("return_request");
  if (request) {
    const scan = at("return_scan");
    const intake = at("return_intake");
    const deliveredAt = seen.get("delivered")?.ts as number | undefined;
    const days = placed?.return_days as number | undefined;
    if (delivery !== "delivered" || deliveredAt === undefined) {
      find("return_without_delivery", "a return of a parcel never delivered");
    } else if (days !== undefined && (request.ts as number) - deliveredAt > days * DAY) {
      find("return_late", `return asked for after the ${String(days)}-day window`);
    }
    // A refund is approved, or waited for, only on a record with no finding at all: a finding
    // from before the return (an order outside the mandate, a dropped event) holds it too.
    if (!scan || !intake) refund = findings.length > 0 ? "hold" : "waiting";
    else {
      const sent = (shipped?.weight_g as number | undefined) ?? 0;
      if (
        !sameWeight(sent, scan.weight_g as number) ||
        !sameWeight(scan.weight_g as number, intake.weight_g as number)
      ) {
        find(
          "return_weight_mismatch",
          "the returned parcel does not weigh what was sent (empty or swapped box)",
        );
      }
      if (intake.serial !== shipped?.serial) {
        find("return_serial_mismatch", "a different item came back");
      }
      if (intake.condition !== "unused") {
        find("return_condition", `the item came back ${String(intake.condition)}`);
      }
      refund = findings.length > 0 ? "hold" : "approve";
    }
  }

  return {
    order_id: order.order_id,
    events_sha256: await sha256Hex(canonicalJson(order.events)),
    mandate: mandateState,
    delivery,
    claim,
    refund,
    findings,
    rejected_events: rejected,
    ok: findings.length === 0,
  };
}

export async function checkOrders(registry: unknown, orders: unknown) {
  const parties = readRegistry(registry);
  if (
    !isObject(orders) ||
    orders.version !== "arl-order-proof/1" ||
    !Array.isArray(orders.orders)
  ) {
    throw new OrderProofInputError("orders must be an arl-order-proof/1 object");
  }
  const list = orders.orders as unknown[];
  if (list.length === 0 || list.length > MAX_ORDERS) {
    throw new OrderProofInputError(`send between 1 and ${String(MAX_ORDERS)} orders`);
  }
  const ids = new Set<string>();
  const results: OrderResult[] = [];
  for (const o of list) {
    if (
      !isObject(o) ||
      typeof o.order_id !== "string" ||
      o.order_id === "" ||
      ids.has(o.order_id)
    ) {
      throw new OrderProofInputError("order ids must be unique strings");
    }
    if (!Array.isArray(o.events) || o.events.length === 0 || o.events.length > MAX_EVENTS) {
      throw new OrderProofInputError(
        `${o.order_id} needs between 1 and ${String(MAX_EVENTS)} events`,
      );
    }
    ids.add(o.order_id);
    results.push(await checkOrder(parties, { order_id: o.order_id, events: o.events }));
  }
  return {
    version: "arl-order-proof-result/1",
    registry_sha256: await sha256Hex(canonicalJson(registry)),
    orders_sha256: await sha256Hex(canonicalJson(orders)),
    orders: results,
    all_ok: results.every((r) => r.ok),
  };
}

/** The MCP tool. */
export function orderProofTool(): Tool {
  return {
    name: "arl_check_order_proof",
    description:
      "Check the signed record of online orders (arl-order-proof/1) before a refund or a dispute answer. The buyer or the buyer's agent, the merchant, the carrier and the warehouse each sign their own events; pass the registry of their keys and the orders. For each order it checks every signature against the registered key and returns: whether the order was inside what the buyer allowed, whether it was delivered, whether a not-received claim is supported or contradicted by the carrier's signed delivery, and for a return whether the parcel that came back matches the one sent (weight, serial number, condition, return window), as refund approve, waiting or hold with a reason for each finding. Offline: it calls nobody, pays nothing and holds no key. Format and a demo: https://github.com/armanalabsai/arlcoin.io/tree/main/examples/order-proof",
    inputSchema: {
      type: "object",
      properties: {
        registry: {
          type: "object",
          description:
            'The parties and their signing keys: { "version": "arl-order-registry/1", "parties": [{ "party_id", "role": buyer | merchant | carrier | warehouse, "signer": 0x address }] }',
        },
        orders: {
          type: "object",
          description: `The records: { "version": "arl-order-proof/1", "orders": [{ "order_id", "events": [{ "order_id", "type", "party_id", "ts", "data", "signature" }] }] }, at most ${String(MAX_ORDERS)} orders`,
        },
      },
      required: ["registry", "orders"],
      additionalProperties: false,
    },
    async run(args) {
      return checkOrders(args.registry, args.orders);
    },
  };
}
