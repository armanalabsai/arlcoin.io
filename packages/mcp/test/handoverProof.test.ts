import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { describe, it } from "node:test";

import { checkHandover, decide, handoverProofTool } from "../src/handoverProof.ts";

// The demo of examples/handover-proof, signed there by test keys.
const demo = (name: string) =>
  JSON.parse(
    readFileSync(
      new URL(`../../../examples/handover-proof/demo/${name}.json`, import.meta.url),
      "utf8",
    ),
  ) as Record<string, unknown>;
const registry = demo("registry");
const records = demo("records");
const copy = <T>(v: T) => JSON.parse(JSON.stringify(v)) as T;
type Rec = { record_id: string; events: { step: string; ts: number }[] };
const recordsOf = (f: Record<string, unknown>) => f.records as Rec[];

describe("handover proof", () => {
  it("reads the demo the way the example checker does", async () => {
    const r = await checkHandover(registry, records);
    assert.equal(
      r.registry_sha256,
      "e199600edb62ce9b6486bd96c1c4be9d6eec08cf18cfb887c13c9cc67f1980d3",
    );
    assert.equal(
      r.records_sha256,
      "3cb434a49de453dccaf303468cceb03f35fc16726320b8119bd798163536920b",
    );
    assert.deepEqual(
      r.records.map((x) => [
        x.record_id,
        x.last_step,
        x.complete,
        x.claim,
        x.findings.map((f) => f.code),
      ]),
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
    assert.deepEqual(r.records[1]?.findings[0]?.between, ["carrier", "handler_destination"]);
    for (const x of r.records) assert.deepEqual(x.rejected_events, []);
  });

  it("drops an event whose data was edited after signing", async () => {
    const f = copy(records);
    const ev = recordsOf(f)[0]?.events[2] as unknown as { data: { pieces: number } };
    ev.data.pieces = 9;
    const r = await checkHandover(registry, f);
    assert.equal(
      r.records[0]?.rejected_events[0]?.reason,
      "signature is not from the registered party key",
    );
    assert.ok(r.records[0].findings.some((x) => x.code === "bad_event"));
  });

  it("holds when a value changed around a step that leaves it out", async () => {
    // Security report 2027-01-02: only neighbouring steps were compared, so one step without the
    // optional fields hid any change around it and the payment was released.
    const url = new URL("../../../examples/handover-proof/make-demo.mjs", import.meta.url).href;
    const { signed } = (await import(url)) as {
      signed: (id: string, step: string, party: string, ts: number, data: unknown) => unknown;
    };
    const f = copy(records);
    const rec = recordsOf(f)[0] as unknown as {
      events: { step: string; party_id: string; ts: number; data: Record<string, unknown> }[];
    };
    rec.events = rec.events.map((e, i) => {
      const data = { ...e.data };
      delete data.weight_g;
      const values =
        i === 0
          ? { weight_g: 10_000, serial: "CAM-A", meter: 100 }
          : i === 1
            ? {}
            : { weight_g: 1000, serial: "CAM-B", meter: 0 };
      return signed("C-2001", e.step, e.party_id, e.ts, { ...data, ...values });
    }) as typeof rec.events;
    const r = await checkHandover(registry, f, { "C-2001": { release_on: "received" } });
    assert.deepEqual(r.records[0]?.rejected_events, []);
    assert.deepEqual(r.records[0].settlement, {
      action: "hold",
      reasons: ["weight_changed", "serial_changed", "meter_went_back"],
      liable_between: ["shipper", "carrier"],
    });
  });

  it("decides settlement per record from the terms", async () => {
    const received = recordsOf(records)[0]?.events.find((e) => e.step === "received");
    const r = await checkHandover(registry, records, {
      "C-2001": { release_on: "received" },
      "C-2002": { release_on: "received" },
      "C-2003": { deliver_by: (received?.ts ?? 0) - 7200 },
    });
    assert.deepEqual(r.records[0]?.settlement, { action: "release", reasons: [] });
    assert.deepEqual(r.records[1]?.settlement, {
      action: "hold",
      reasons: ["pieces_changed", "weight_changed", "claim_supported"],
      liable_between: ["carrier", "handler_destination"],
    });
    assert.equal(r.records[3]?.settlement, undefined);
  });

  it("does not release on a step whose event failed its own check", async () => {
    // Security report 2026-12-22: the decision looked for the release step among every event of
    // the file, also the ones the check had refused.
    const forged = copy(records);
    const received = recordsOf(forged)[0]?.events.find((e) => e.step === "received");
    (received as { signature?: string }).signature = `0x${"11".repeat(65)}`;
    const r = await checkHandover(registry, forged, { "C-2001": { release_on: "received" } });
    const rec = r.records[0];
    assert.equal(rec?.last_step, "arrived");
    assert.equal(rec.rejected_events[0]?.step, "received");
    assert.deepEqual(rec.settlement, { action: "wait", reasons: [] });
  });

  it("reads lateness from the last accepted step, whatever follows it in the file", async () => {
    const late = copy(records);
    const events = recordsOf(late)[0]?.events ?? [];
    const last = events.at(-1) as { step: string; ts: number };
    events.push({ ...copy(last), ts: 1, signature: `0x${"11".repeat(65)}` } as Rec["events"][0]);
    const r = await checkHandover(registry, late, { "C-2001": { deliver_by: last.ts - 10 } });
    const rec = r.records[0];
    assert.equal(rec?.complete, true);
    assert.equal(rec.rejected_events.length, 1);
    assert.deepEqual(rec.settlement, { action: "hold", reasons: ["late"] });
  });

  it("a forged early copy of the release step, first in the file, does not undo lateness", async () => {
    const late = copy(records);
    const events = recordsOf(late)[0]?.events ?? [];
    const received = events.find((e) => e.step === "received") as { step: string; ts: number };
    const forged = { ...copy(received), ts: 1, signature: `0x${"11".repeat(65)}` };
    events.unshift(forged);
    const r = await checkHandover(registry, late, {
      "C-2001": { release_on: "received", deliver_by: received.ts - 10 },
    });
    const rec = r.records[0];
    assert.equal(rec?.complete, true);
    assert.deepEqual(
      rec.rejected_events.map((e) => [e.index, e.step]),
      [[0, "received"]],
    );
    assert.deepEqual(rec.settlement, { action: "hold", reasons: ["late"] });
  });

  it("a claim signed after the delivery does not make the delivery late", async () => {
    const received = recordsOf(records)[2]?.events.find((e) => e.step === "received");
    const r = await checkHandover(registry, records, {
      "C-2003": { deliver_by: (received?.ts ?? 0) + 3600 },
    });
    const rec = r.records[2];
    assert.equal(rec?.claim, "contradicted");
    assert.deepEqual(rec.settlement, { action: "release", reasons: [] });
  });

  it("refuses an unknown file and is offered as a tool", async () => {
    await assert.rejects(
      checkHandover(registry, { version: "x", records: [] }),
      /unknown records file/,
    );
    const tool = handoverProofTool();
    assert.equal(tool.name, "arl_check_handover");
    const out = (await tool.run({ registry, records })) as { all_ok: boolean };
    assert.equal(out.all_ok, false);
  });
});

// Security report 2026-12-27: a meter that reads less than at the step before is a change of what
// was handed over, and the default terms released the payment on it.
describe("the default terms of a payment that waits on delivery", () => {
  it("hold when a meter went back", () => {
    const result = {
      record_id: "R-1",
      profile: "rental",
      complete: true,
      claim: "none",
      findings: [
        { code: "meter_went_back", reason: "", step: "taken_back", between: ["renter", "owner"] },
      ],
      rejected_events: [],
      ok: false,
    } as unknown as Parameters<typeof decide>[0];
    assert.deepEqual(decide(result, {}, [{ step: "taken_back", ts: 1 }]), {
      action: "hold",
      reasons: ["meter_went_back"],
      liable_between: ["renter", "owner"],
    });
  });
});
