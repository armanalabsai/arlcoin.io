import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { describe, it } from "node:test";
import { URL } from "node:url";
import { checkRecords, sameWeight } from "./check.mjs";
import { demo, signed } from "./make-demo.mjs";

const load = (p) => JSON.parse(readFileSync(new URL(p, import.meta.url), "utf8"));
const registry = load("./demo/registry.json");
const records = load("./demo/records.json");
const copy = (v) => JSON.parse(JSON.stringify(v));
const codes = (r) => r.findings.map((f) => f.code);
/** The result for one record, after `change` edited its events. */
function one(id, change = () => {}, profiles) {
  const rec = copy(records.records.find((x) => x.record_id === id));
  change(rec.events, rec);
  const file = { version: "arl-handover-proof/1", records: [rec] };
  return checkRecords(registry, profiles ? { ...file, profiles } : file).records[0];
}
const at = (events, step) => events.find((e) => e.step === step);
const finding = (r, code) => r.findings.find((f) => f.code === code);

describe("handover proof check", () => {
  it("the committed demo is what make-demo.mjs writes", () => {
    assert.deepEqual(demo(), { registry, records });
  });

  it("reads the six demo records", () => {
    const r = checkRecords(registry, records);
    assert.equal(r.all_ok, false);
    assert.deepEqual(
      r.records.map((x) => [x.record_id, x.last_step, x.complete, x.claim, codes(x)]),
      [
        ["C-2001", "received", true, "none", []],
        [
          "C-2002",
          "received",
          true,
          "supported",
          ["pieces_changed", "weight_changed", "claim_supported"],
        ],
        ["C-2003", "received", true, "contradicted", ["claim_contradicted"]],
        ["R-3001", "taken_back", true, "none", []],
        ["R-3002", "taken_back", true, "none", ["damage_noted"]],
        [
          "I-4001",
          "inspected",
          true,
          "contradicted",
          ["serial_changed", "damage_noted", "claim_contradicted"],
        ],
      ],
    );
  });

  it("names the two parties between which a piece went missing", () => {
    const f = finding(one("C-2002"), "pieces_changed");
    assert.equal(f.step, "arrived");
    assert.deepEqual(f.between, ["carrier", "handler_destination"]);
  });

  it("compares weight, serial and meter across a step that leaves them out", () => {
    // Security report 2027-01-02: only neighbouring steps were compared, so one step without the
    // optional fields hid any change around it.
    const edit = (ev, step, party, change) => {
      const old = at(ev, step);
      ev[ev.indexOf(old)] = signed("C-2001", step, party, old.ts, change({ ...old.data }));
    };
    const r = one("C-2001", (ev) => {
      const steps = ev.filter((e) => e.step !== "claim");
      for (const [i, e] of steps.entries()) {
        edit(ev, e.step, e.party_id, (d) => {
          delete d.weight_g;
          if (i === 0) return { ...d, weight_g: 10_000, serial: "CAM-A", meter: 100 };
          if (i === 1) return d;
          return { ...d, weight_g: 1000, serial: "CAM-B", meter: 0 };
        });
      }
    });
    assert.deepEqual(r.rejected_events, []);
    assert.deepEqual(codes(r), ["weight_changed", "serial_changed", "meter_went_back"]);
    // Named are the last party that signed the value and the first that signed another one.
    assert.deepEqual(finding(r, "weight_changed").between, ["shipper", "carrier"]);
  });

  it("supports a loss claim while the consignee has not signed", () => {
    const r = one("C-2003", (ev) => ev.splice(ev.indexOf(at(ev, "received")), 1));
    assert.equal(r.complete, false);
    assert.equal(r.last_step, "arrived");
    assert.equal(r.claim, "supported");
  });

  it("contradicts a damage claim when nobody signed damage", () => {
    const r = one("C-2003", (ev) => {
      const old = at(ev, "claim");
      ev[ev.indexOf(old)] = signed("C-2003", "claim", "consignee-1", old.ts, { kind: "damage" });
    });
    assert.equal(r.claim, "contradicted");
  });

  it("does not let an edited step pass", () => {
    const r = one("C-2001", (ev) => {
      at(ev, "arrived").data.pieces = 3;
    });
    assert.deepEqual(codes(r), ["bad_event"]);
    assert.equal(r.rejected_events[0].reason, "signature is not from the registered party key");
    assert.equal(r.rejected_events[1].reason, "step out of order");
    assert.equal(r.last_step, "uplifted");
  });

  it("refuses a step signed by a party with another role", () => {
    const r = one("C-2001", (ev) => {
      const old = at(ev, "received");
      ev[ev.indexOf(old)] = signed("C-2001", "received", "shipper-1", old.ts, old.data);
    });
    assert.equal(r.rejected_events[0].reason, "a shipper cannot write received");
    assert.equal(r.complete, false);
  });

  it("refuses a claim from a party that may not claim", () => {
    const r = one("C-2001", (ev) => {
      ev.push(signed("C-2001", "claim", "airline-1", at(ev, "received").ts + 1, { kind: "loss" }));
    });
    assert.equal(r.claim, "none");
    assert.equal(r.rejected_events[0].reason, "a carrier cannot write claim");
  });

  it("flags a rented item that comes back as another one", () => {
    const r = one("R-3001", (ev) => {
      const old = at(ev, "taken_back");
      ev[ev.indexOf(old)] = signed("R-3001", "taken_back", "rental-shop-1", old.ts, {
        ...old.data,
        serial: "CAM-00000",
      });
    });
    assert.deepEqual(codes(r), ["serial_changed"]);
    assert.deepEqual(finding(r, "serial_changed").between, ["renter", "owner"]);
  });

  it("flags a meter that reads less than before", () => {
    const r = one("R-3001", (ev) => {
      const old = at(ev, "taken_back");
      ev[ev.indexOf(old)] = signed("R-3001", "taken_back", "rental-shop-1", old.ts, {
        ...old.data,
        meter: 100,
      });
    });
    assert.deepEqual(codes(r), ["meter_went_back"]);
  });

  it("supports a damage claim on the declared item", () => {
    const r = one("I-4001", (ev) => {
      const old = at(ev, "inspected");
      ev[ev.indexOf(old)] = signed("I-4001", "inspected", "assessor-1", old.ts, {
        ...old.data,
        serial: "W-551203",
      });
    });
    assert.equal(r.claim, "supported");
    assert.deepEqual(codes(r), ["damage_noted", "claim_supported"]);
  });

  it("accepts a profile carried in the records file", () => {
    const profiles = {
      two_hands: {
        steps: [
          ["given", "shipper"],
          ["got", "consignee"],
        ],
        claimants: ["consignee"],
        weight_permille: 5,
      },
    };
    const state = { ref: "X-1", pieces: 2, weight_g: 50_000, condition: "ok" };
    const r = one(
      "C-2001",
      (ev, rec) => {
        rec.profile = "two_hands";
        ev.length = 0;
        ev.push(signed("C-2001", "given", "shipper-1", 10, state));
        ev.push(signed("C-2001", "got", "consignee-1", 20, { ...state, weight_g: 49_000 }));
      },
      profiles,
    );
    assert.deepEqual(codes(r), ["weight_changed"]);
  });

  it("rejects malformed input", () => {
    const bad = (file, re) => assert.throws(() => checkRecords(registry, file), re);
    bad({ version: "x", records: [] }, /unknown records file/);
    bad(
      {
        version: "arl-handover-proof/1",
        records: [{ record_id: "a", profile: "nope", events: [1] }],
      },
      /unknown profile/,
    );
    bad({ version: "arl-handover-proof/1", records: [], profiles: { rental: {} } }, /built in/);
    bad(
      { version: "arl-handover-proof/1", records: [], profiles: { p: { steps: [["a", "b"]] } } },
      /bad profile/,
    );
    assert.throws(() => checkRecords({ version: "x" }, records), /unknown registry/);
  });

  it("compares weights with the profile's tolerance", () => {
    assert.equal(sameWeight(182_400, 181_000, 10), true);
    assert.equal(sameWeight(182_400, 180_000, 10), false);
    assert.equal(sameWeight(500, 515, 10), true);
    assert.equal(sameWeight(500, 525, 10), false);
  });
});
