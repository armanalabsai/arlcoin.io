import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { describe, it } from "node:test";
import { URL } from "node:url";

import { checkRecords } from "../check.mjs";
import { KEYS } from "../make-demo.mjs";
import { adapt } from "./adapt.mjs";

const load = (p) => JSON.parse(readFileSync(new URL(p, import.meta.url), "utf8"));
const registry = load("../demo/registry.json");
const sign = ({ message, ...e }) => ({ ...e, signature: KEYS[e.party_id].key.sign(message) });

/** Istanbul to Dubai: the shipper's tender from EPCIS, every later step from the Cargospot
 * Track & Trace answer for the same air waybill. */
function lane(edit = (x) => x) {
  const shipper = adapt(load("./epcis-mapping.json"), load("./epcis-sample.json")).drafts.filter(
    (d) => d.step === "tendered",
  );
  const csp = adapt(load("./cargospot-mapping.json"), edit(load("./cargospot-sample.json")));
  const events = [...shipper, ...csp.drafts].sort((a, b) => a.ts - b.ts).map(sign);
  const file = {
    version: "arl-handover-proof/1",
    records: [{ record_id: "C-5001", profile: "air_cargo", events }],
  };
  return { csp, result: checkRecords(registry, file).records[0] };
}

describe("CHAMP Cargospot Track & Trace reader", () => {
  it("reads code, airport, pieces, weight and time, with zone-less times as UTC", () => {
    const { csp } = lane();
    assert.deepEqual(csp.unmatched, []);
    assert.deepEqual(
      csp.drafts.map((d) => [d.step, d.party_id, d.data.pieces, d.data.weight_g, d.data.ref, d.ts]),
      [
        [
          "accepted",
          "ground-origin-1",
          4,
          182400,
          "AWB-020-12345675",
          Date.UTC(2026, 11, 17, 7) / 1000,
        ],
        [
          "uplifted",
          "airline-1",
          4,
          182400,
          "AWB-020-12345675",
          Date.UTC(2026, 11, 17, 18, 30) / 1000,
        ],
        [
          "arrived",
          "ground-destination-1",
          4,
          182300,
          "AWB-020-12345675",
          Date.UTC(2026, 11, 18, 1) / 1000,
        ],
        [
          "received",
          "consignee-1",
          4,
          182300,
          "AWB-020-12345675",
          Date.UTC(2026, 11, 18, 9) / 1000,
        ],
      ],
    );
  });

  it("the same answer as the FSU messages: the consignment passes the handover check", () => {
    const { result } = lane();
    assert.deepEqual(result.findings, []);
    assert.equal(result.complete, true);
  });

  it("a piece short at Dubai is found between the airline and the Dubai handler", () => {
    const { result } = lane((awb) => ({
      ...awb,
      events: awb.events.map((e, i) =>
        i >= 2 ? { ...e, pieces: 3, weight: { amount: 137, unit: "KG" } } : e,
      ),
    }));
    assert.ok(
      result.findings.some((f) => f.code === "pieces_changed"),
      JSON.stringify(result.findings),
    );
  });

  it("reads a local-time profile with the mapping's offset and lists an unmapped milestone", () => {
    const mapping = { ...load("./cargospot-mapping.json"), utc_offset_minutes: 180 };
    const awb = load("./cargospot-sample.json");
    awb.events.push({
      actionStatus: { code: "FOH" },
      onload: { code: "IST" },
      pieces: 4,
      time: "2026-12-17T06:00:00",
    });
    const out = adapt(mapping, awb);
    assert.equal(out.drafts[0].ts, Date.UTC(2026, 11, 17, 4) / 1000);
    assert.deepEqual(out.unmatched, [{ index: 4, code: "FOH", airport: "IST", flight: undefined }]);
  });
});
