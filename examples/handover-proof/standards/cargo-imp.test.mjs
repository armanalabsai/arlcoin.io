import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { describe, it } from "node:test";
import { URL } from "node:url";

import { checkRecords } from "../check.mjs";
import { KEYS } from "../make-demo.mjs";
import { adapt } from "./adapt.mjs";
import { parseFsu } from "./cargo-imp.mjs";

const load = (p) => JSON.parse(readFileSync(new URL(p, import.meta.url), "utf8"));
const registry = load("../demo/registry.json");
const sign = ({ message, ...e }) => ({ ...e, signature: KEYS[e.party_id].key.sign(message) });

/** Istanbul to Dubai: the shipper's tender from EPCIS, every later step from FSU messages. */
function lane(editFsu = (x) => x) {
  const shipper = adapt(load("./epcis-mapping.json"), load("./epcis-sample.json")).drafts.filter(
    (d) => d.step === "tendered",
  );
  const fsu = adapt(load("./fsu-mapping.json"), editFsu(load("./fsu-sample.json")));
  const events = [...shipper, ...fsu.drafts].sort((a, b) => a.ts - b.ts).map(sign);
  const file = {
    version: "arl-handover-proof/1",
    records: [{ record_id: "C-5001", profile: "air_cargo", events }],
  };
  return { fsu, result: checkRecords(registry, file).records[0] };
}

describe("Cargo-IMP FSU reader", () => {
  it("reads status code, time, flight, airport, pieces and weight", () => {
    const { awb, events, unread } = parseFsu(
      "FSU/16\n020-12345675ISTDXB/T4K182.4\nDEP/TK0760/17DEC1830/IST/DXB/T4K182.4",
      2026,
    );
    assert.equal(awb, "020-12345675");
    assert.deepEqual(unread, []);
    assert.deepEqual(events[0], {
      code: "DEP",
      awb: "020-12345675",
      airport: "IST",
      flight: "TK0760",
      ts: Date.UTC(2026, 11, 17, 18, 30) / 1000,
      pieces: 4,
      weight_g: 182400,
      part: false,
      damaged: false,
    });
  });

  it("marks a discrepancy as damaged and reports a line it cannot date", () => {
    const r = parseFsu(
      "FSU/16\n020-12345675ISTDXB\nDIS/18DEC0200/DXB/T4K182.3/DMG\nARR/TK0760",
      2026,
    );
    assert.equal(r.events[0].damaged, true);
    assert.equal(r.unread[0].reason, "no date");
  });

  it("refuses text that is not an FSU and a call without a year", () => {
    assert.throws(() => parseFsu("FWB/16\n020-12345675", 2026), /not an FSU/);
    assert.throws(() => parseFsu("FSU/16\n020-12345675IST", undefined), /year/);
  });

  it("an Istanbul to Dubai consignment from EPCIS and FSU passes the handover check", () => {
    const { fsu, result } = lane();
    assert.deepEqual(
      fsu.drafts.map((d) => [d.step, d.party_id, d.data.pieces]),
      [
        ["accepted", "ground-origin-1", 4],
        ["uplifted", "airline-1", 4],
        ["arrived", "ground-destination-1", 4],
        ["received", "consignee-1", 4],
      ],
    );
    assert.deepEqual(result.findings, []);
    assert.equal(result.complete, true);
  });

  it("a piece short at Dubai is found between the airline and the Dubai handler", () => {
    const { result } = lane((msgs) =>
      msgs.map((m, i) => (i >= 2 ? m.replace(/T4K182\.3/, "T3K137.0") : m)),
    );
    assert.ok(
      result.findings.some((f) => f.code === "pieces_changed"),
      JSON.stringify(result.findings),
    );
  });
});
