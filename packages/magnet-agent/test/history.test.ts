import assert from "node:assert/strict";
import { describe, it } from "node:test";

import { emptyHistory, loadHistory, recordHire } from "../src/history.ts";

const AGENT = "0x00000000000000000000000000000000000A6E7A" as const;
const OTHER = "0x00000000000000000000000000000000000B0B00" as const;

describe("loadHistory", () => {
  it("starts fresh, one block before the start, when nothing is stored", () => {
    const h = loadHistory(undefined, AGENT, 100n);
    assert.deepEqual(h, emptyHistory(AGENT, 100n));
    assert.equal(h.cursor, "99");
  });

  it("keeps a stored history of the same agent", () => {
    const stored = { ...emptyHistory(AGENT, 100n), cursor: "500", uris: { "7": "data:x" } };
    const h = loadHistory(JSON.stringify(stored), AGENT, 100n);
    assert.equal(h.cursor, "500");
    assert.equal(h.uris["7"], "data:x");
  });

  it("starts fresh on damaged JSON, another agent's history or a bad cursor", () => {
    assert.equal(loadHistory("{", AGENT, 100n).cursor, "99");
    assert.equal(loadHistory(JSON.stringify(emptyHistory(OTHER, 5n)), AGENT, 100n).cursor, "99");
    const bad = { ...emptyHistory(AGENT, 100n), cursor: "-1" };
    assert.equal(loadHistory(JSON.stringify(bad), AGENT, 100n).cursor, "99");
  });
});

describe("recordHire", () => {
  const hire = {
    jobId: 12n,
    provider: OTHER,
    owner: "0x0000000000000000000000000000000000000C0C" as const,
    budget: 50n * 10n ** 18n,
    openedAt: 1_800_000_000n,
  };

  it("stores the planned budget and the listing owner with the job", () => {
    const h = recordHire(emptyHistory(AGENT, 100n), hire);
    assert.deepEqual(h.jobs, [
      {
        jobId: "12",
        provider: OTHER,
        openedAt: "1800000000",
        owner: hire.owner,
        budget: "50000000000000000000",
      },
    ]);
  });

  it("adds them to a job the event scan already recorded, and survives a reload", () => {
    const scanned = {
      ...emptyHistory(AGENT, 100n),
      jobs: [{ jobId: "12", provider: OTHER, openedAt: "1799999990" }],
    };
    const h = loadHistory(JSON.stringify(recordHire(scanned, hire)), AGENT, 100n);
    assert.equal(h.jobs.length, 1);
    const [job] = h.jobs;
    assert.ok(job);
    assert.equal(job.openedAt, "1799999990");
    assert.equal(job.budget, "50000000000000000000");
    assert.equal(job.owner, hire.owner);
  });
});
