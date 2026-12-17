// Writes demo/registry.json and demo/records.json: six made-up handovers in three profiles,
// signed with public test keys that must never hold value. Run it again to get the same files.
//
//   node make-demo.mjs

import { createHash } from "node:crypto";
import { mkdirSync, writeFileSync } from "node:fs";
import process from "node:process";
import { URL, fileURLToPath, pathToFileURL } from "node:url";
import { testKey } from "../order-proof/make-demo.mjs";
import { eventMessage } from "./check.mjs";

const photo = (label) => createHash("sha256").update(label).digest("hex");
const key = (role) => ({ role, key: testKey(`arl handover-proof demo ${role}`) });

export const KEYS = {
  "shipper-1": key("shipper"),
  "ground-origin-1": key("handler_origin"),
  "airline-1": key("carrier"),
  "ground-destination-1": key("handler_destination"),
  "consignee-1": key("consignee"),
  "rental-shop-1": key("owner"),
  "renter-1": key("renter"),
  "policyholder-1": key("policyholder"),
  "assessor-1": key("assessor"),
};

/** One signed event. */
export function signed(recordId, step, partyId, ts, data) {
  const e = { step, record_id: recordId, party_id: partyId, ts, data };
  return { ...e, signature: KEYS[partyId].key.sign(eventMessage(e)) };
}

const T0 = 1_796_000_000;
const HOUR = 3600;
const DAY = 24 * HOUR;

/** An air cargo consignment: what each of the five parties signed, step by step. */
function cargo(id, states) {
  const who = ["shipper-1", "ground-origin-1", "airline-1", "ground-destination-1", "consignee-1"];
  const step = ["tendered", "accepted", "uplifted", "arrived", "received"];
  return states.map((s, i) =>
    signed(id, step[i], who[i], T0 + i * 6 * HOUR, { ref: `AWB-${id}`, condition: "ok", ...s }),
  );
}

/** A rented camera: out, taken, returned, taken back. */
function rental(id, back) {
  const out = {
    ref: `ASSET-${id}`,
    pieces: 1,
    serial: "CAM-77410",
    meter: 18_240,
    condition: "ok",
  };
  return [
    signed(id, "handed_out", "rental-shop-1", T0, { ...out, photo_sha256: photo(`out ${id}`) }),
    signed(id, "taken", "renter-1", T0 + HOUR, out),
    signed(id, "returned", "renter-1", T0 + 3 * DAY, { ...out, meter: 19_105 }),
    signed(id, "taken_back", "rental-shop-1", T0 + 3 * DAY + HOUR, {
      ...out,
      meter: 19_105,
      ...back,
      photo_sha256: photo(`back ${id}`),
    }),
  ];
}

export function demo() {
  const registry = {
    version: "arl-handover-registry/1",
    parties: Object.entries(KEYS).map(([party_id, { role, key: k }]) => ({
      party_id,
      role,
      signer: k.address,
    })),
  };
  const full = { pieces: 4, weight_g: 182_400 };
  const records = {
    version: "arl-handover-proof/1",
    records: [
      // Clean: five parties signed the same four pieces.
      { record_id: "C-2001", profile: "air_cargo", events: cargo("C-2001", Array(5).fill(full)) },
      // One piece is missing from the destination handler on; the consignee claims a shortage.
      {
        record_id: "C-2002",
        profile: "air_cargo",
        events: [
          ...cargo("C-2002", [
            full,
            full,
            full,
            { pieces: 3, weight_g: 136_900 },
            { pieces: 3, weight_g: 136_800 },
          ]),
          signed("C-2002", "claim", "consignee-1", T0 + 2 * DAY, { kind: "shortage" }),
        ],
      },
      // The consignee signed all four pieces as received and then claims a loss.
      {
        record_id: "C-2003",
        profile: "air_cargo",
        events: [
          ...cargo("C-2003", Array(5).fill(full)),
          signed("C-2003", "claim", "consignee-1", T0 + 2 * DAY, { kind: "loss" }),
        ],
      },
      // A rental that came back as it left.
      { record_id: "R-3001", profile: "rental", events: rental("R-3001", {}) },
      // A rental the owner signed as damaged on return.
      {
        record_id: "R-3002",
        profile: "rental",
        events: rental("R-3002", { condition: "damaged" }),
      },
      // An insured watch: the item the assessor inspected is not the one declared.
      {
        record_id: "I-4001",
        profile: "insured_item",
        events: [
          signed("I-4001", "declared", "policyholder-1", T0, {
            ref: "POLICY-88-ITEM-2",
            pieces: 1,
            serial: "W-551203",
            condition: "ok",
            photo_sha256: photo("declared I-4001"),
          }),
          signed("I-4001", "inspected", "assessor-1", T0 + 40 * DAY, {
            ref: "POLICY-88-ITEM-2",
            pieces: 1,
            serial: "W-990001",
            condition: "damaged",
            photo_sha256: photo("inspected I-4001"),
          }),
          signed("I-4001", "claim", "policyholder-1", T0 + 41 * DAY, { kind: "damage" }),
        ],
      },
    ],
  };
  return { registry, records };
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  const dir = new URL("./demo/", import.meta.url);
  mkdirSync(fileURLToPath(dir), { recursive: true });
  const { registry, records } = demo();
  writeFileSync(new URL("registry.json", dir), `${JSON.stringify(registry, null, 2)}\n`);
  writeFileSync(new URL("records.json", dir), `${JSON.stringify(records, null, 2)}\n`);
}
