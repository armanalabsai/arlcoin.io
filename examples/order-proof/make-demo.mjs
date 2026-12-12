// Writes demo/registry.json and demo/orders.json: four orders of a made-up shop, signed with
// public test keys that must never hold value. Run it again to get the same files.
//
//   node make-demo.mjs

import { Buffer } from "node:buffer";
import { createHash } from "node:crypto";
import { mkdirSync, writeFileSync } from "node:fs";
import process from "node:process";
import { URL, fileURLToPath, pathToFileURL } from "node:url";
import { curve, keccak256 } from "../partners/fizzl-guard/check.mjs";
import { eventMessage } from "./check.mjs";

const { N, G, mod, inv, mul } = curve;
const hex = (b) => Buffer.from(b).toString("hex");
const be32 = (n) => n.toString(16).padStart(64, "0");
const photo = (label) => createHash("sha256").update(label).digest("hex");

/** A test key from a seed: its address and an EIP-191 personal_sign with a derived nonce. */
export function testKey(seed) {
  const d = mod(BigInt(`0x${hex(keccak256(Buffer.from(seed)))}`), N);
  const pub = mul(G, d);
  const address = `0x${hex(keccak256(Buffer.from(be32(pub[0]) + be32(pub[1]), "hex"))).slice(24)}`;
  const sign = (message) => {
    const msg = Buffer.from(message, "utf8");
    const digest = keccak256(
      Buffer.concat([Buffer.from(`\x19Ethereum Signed Message:\n${msg.length}`), msg]),
    );
    const e = mod(BigInt(`0x${hex(digest)}`), N);
    const k = mod(BigInt(`0x${hex(keccak256(Buffer.concat([Buffer.from(seed), digest])))}`), N);
    const R = mul(G, k);
    const r = mod(R[0], N);
    let s = mod(inv(k, N) * (e + r * d), N);
    let v = Number(R[1] & 1n);
    if (s > N / 2n) {
      s = N - s;
      v ^= 1;
    }
    return `0x${be32(r)}${be32(s)}${(27 + v).toString(16)}`;
  };
  return { address, sign };
}

export const KEYS = {
  "buyer-agent-1": { role: "buyer", key: testKey("arl order-proof demo buyer") },
  "shop-1": { role: "merchant", key: testKey("arl order-proof demo merchant") },
  "carrier-1": { role: "carrier", key: testKey("arl order-proof demo carrier") },
  "warehouse-1": { role: "warehouse", key: testKey("arl order-proof demo warehouse") },
};

/** One signed event. */
export function signed(orderId, type, partyId, ts, data) {
  const e = { type, order_id: orderId, party_id: partyId, ts, data };
  return { ...e, signature: KEYS[partyId].key.sign(eventMessage(e)) };
}

const T0 = 1_796_000_000;
const HOUR = 3600;
const DAY = 24 * HOUR;

/** The events every demo order starts with: mandate, order, shipment, delivery. */
function purchase(id, serial, weight) {
  return [
    signed(id, "mandate", "buyer-agent-1", T0, {
      sku: "HEADPHONES-X2",
      max_qty: 1,
      max_price: "129990000",
      currency: "USDC",
    }),
    signed(id, "order", "shop-1", T0 + 60, {
      sku: "HEADPHONES-X2",
      qty: 1,
      price: "124500000",
      currency: "USDC",
      return_days: 14,
    }),
    signed(id, "shipped", "shop-1", T0 + 5 * HOUR, {
      tracking: `TRK-${id}`,
      serial,
      weight_g: weight,
      photo_sha256: photo(`packed ${id}`),
    }),
    signed(id, "delivered", "carrier-1", T0 + 2 * DAY, {
      tracking: `TRK-${id}`,
      weight_g: weight + 4,
    }),
  ];
}

/** A return of a delivered order, with what the carrier and the warehouse measured. */
function returned(id, scanWeight, intake) {
  return [
    signed(id, "return_request", "buyer-agent-1", T0 + 5 * DAY, { reason: "not as expected" }),
    signed(id, "return_scan", "carrier-1", T0 + 6 * DAY, {
      tracking: `RET-${id}`,
      weight_g: scanWeight,
    }),
    signed(id, "return_intake", "warehouse-1", T0 + 8 * DAY, {
      ...intake,
      photo_sha256: photo(`intake ${id}`),
    }),
  ];
}

export function demo() {
  const registry = {
    version: "arl-order-registry/1",
    parties: Object.entries(KEYS).map(([party_id, { role, key }]) => ({
      party_id,
      role,
      signer: key.address,
    })),
  };
  const orders = {
    version: "arl-order-proof/1",
    orders: [
      { order_id: "A-1001", events: purchase("A-1001", "SN-48211", 612) },
      {
        order_id: "A-1002",
        events: [
          ...purchase("A-1002", "SN-48212", 612),
          ...returned("A-1002", 609, { serial: "SN-48212", weight_g: 610, condition: "unused" }),
        ],
      },
      {
        order_id: "A-1003",
        events: [
          ...purchase("A-1003", "SN-48213", 612),
          ...returned("A-1003", 141, { serial: "SN-48213", weight_g: 140, condition: "unused" }),
        ],
      },
      {
        order_id: "A-1004",
        events: [
          ...purchase("A-1004", "SN-48214", 612),
          signed("A-1004", "claim", "buyer-agent-1", T0 + 4 * DAY, { kind: "not_received" }),
        ],
      },
    ],
  };
  return { registry, orders };
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  const dir = new URL("./demo/", import.meta.url);
  mkdirSync(fileURLToPath(dir), { recursive: true });
  const { registry, orders } = demo();
  writeFileSync(new URL("registry.json", dir), `${JSON.stringify(registry, null, 2)}\n`);
  writeFileSync(new URL("orders.json", dir), `${JSON.stringify(orders, null, 2)}\n`);
}
