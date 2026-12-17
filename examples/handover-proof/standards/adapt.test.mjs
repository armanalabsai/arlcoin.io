import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { describe, it } from "node:test";
import { URL } from "node:url";

import { checkRecords } from "../check.mjs";
import { KEYS } from "../make-demo.mjs";
import { adapt, grams } from "./adapt.mjs";

const load = (p) => JSON.parse(readFileSync(new URL(p, import.meta.url), "utf8"));
const registry = load("../demo/registry.json");
const sign = ({ message, ...e }) => ({ ...e, signature: KEYS[e.party_id].key.sign(message) });

/** The record built from the EPCIS events (shipper, origin handler) and the ONE Record events
 * (airline, destination handler, consignee), signed by each party with its own key. */
function chain(editOneRecord = (x) => x) {
  const a = adapt(load("./epcis-mapping.json"), load("./epcis-sample.json"));
  const b = adapt(
    load("./one-record-mapping.json"),
    editOneRecord(load("./one-record-sample.json")),
  );
  const events = [...a.drafts, ...b.drafts].sort((x, y) => x.ts - y.ts).map(sign);
  const file = {
    version: "arl-handover-proof/1",
    records: [{ record_id: "C-5001", profile: "air_cargo", events }],
  };
  return { a, b, result: checkRecords(registry, file).records[0] };
}

describe("standards adapter", () => {
  it("reads EPCIS 2.0 events into drafts and reports the event no step maps", () => {
    const { a } = chain();
    assert.deepEqual(
      a.drafts.map((d) => [d.step, d.party_id, d.data.pieces, d.data.weight_g, d.data.ref]),
      [
        ["tendered", "shipper-1", 4, 182400, "AWB-020-12345675"],
        ["accepted", "ground-origin-1", 4, 182500, "AWB-020-12345675"],
      ],
    );
    assert.equal(a.unmatched.length, 1);
    assert.equal(a.unmatched[0].bizStep, "inspecting");
  });

  it("reads ONE Record logistics events through the mapping's paths", () => {
    const { b } = chain();
    assert.deepEqual(
      b.drafts.map((d) => [d.step, d.party_id, d.data.pieces, d.data.weight_g]),
      [
        ["uplifted", "airline-1", 4, 182400],
        ["arrived", "ground-destination-1", 4, 182300],
        ["received", "consignee-1", 4, 182300],
      ],
    );
    assert.equal(b.unmatched.length, 0);
  });

  it("the signed chain from both standards passes the handover check", () => {
    const { result } = chain();
    assert.deepEqual(result.findings, []);
    assert.equal(result.rejected_events.length, 0);
    assert.equal(result.complete, true);
  });

  it("a piece missing at the destination handler is found between carrier and handler", () => {
    const { result } = chain((events) => {
      for (const e of events.slice(1)) e["cargo:eventFor"]["cargo:pieceCount"] = 3;
      return events;
    });
    const f = result.findings.find((x) => x.code === "pieces_changed");
    assert.ok(f, JSON.stringify(result.findings));
  });

  it("converts weight units", () => {
    assert.equal(grams(1.5, "KGM"), 1500);
    assert.equal(grams(250, "GRM"), 250);
    assert.equal(grams(1, "LBR"), 454);
    assert.equal(grams(0, "KGM"), undefined);
  });
});
