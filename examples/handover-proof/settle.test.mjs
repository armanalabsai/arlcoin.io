import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { describe, it } from "node:test";
import { URL } from "node:url";

import { checkRecords } from "./check.mjs";
import { decide } from "./settle.mjs";

const load = (p) => JSON.parse(readFileSync(new URL(p, import.meta.url), "utf8"));
const registry = load("./demo/registry.json");
const records = load("./demo/records.json");
/** The check result and the signed events of one demo record, optionally cut after n events. */
function one(id, n) {
  const rec = JSON.parse(JSON.stringify(records.records.find((r) => r.record_id === id)));
  if (n !== undefined) rec.events = rec.events.slice(0, n);
  const result = checkRecords(registry, { version: records.version, records: [rec] }).records[0];
  return { result, events: rec.events };
}

describe("conditional settlement", () => {
  it("releases a complete record with no finding", () => {
    const { result, events } = one("C-2001");
    assert.deepEqual(decide(result, {}, events), { action: "release", reasons: [] });
  });

  it("holds when pieces changed, and names the two parties between which they did", () => {
    const { result, events } = one("C-2002");
    const d = decide(result, {}, events);
    assert.equal(d.action, "hold");
    assert.ok(d.reasons.includes("pieces_changed"));
    assert.deepEqual(d.liable_between, ["carrier", "handler_destination"]);
  });

  it("does not hold for a claim the signed chain contradicts", () => {
    const { result, events } = one("C-2003");
    assert.equal(decide(result, {}, events).action, "release");
  });

  it("waits while the release step is not reached", () => {
    const { result, events } = one("C-2001", 3);
    assert.equal(decide(result, { release_on: "received" }, events).action, "wait");
  });

  it("holds a delivery signed after the agreed time", () => {
    const { result, events } = one("C-2001");
    const received = events.find((e) => e.step === "received");
    const d = decide(result, { deliver_by: received.ts - 3600, late_after_hours: 0 }, events);
    assert.deepEqual(d, { action: "hold", reasons: ["late"] });
    const ok = decide(result, { deliver_by: received.ts - 3600, late_after_hours: 2 }, events);
    assert.equal(ok.action, "release");
  });
});
