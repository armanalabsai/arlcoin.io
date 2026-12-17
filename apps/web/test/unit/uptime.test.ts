import assert from "node:assert/strict";
import { describe, it } from "node:test";

import { appendRun, summarize } from "../../src/content/uptime.ts";

const DAY = 86_400_000;
const NOW = Date.parse("2026-12-16T18:00:00.000Z");
const at = (daysAgo: number, ok: boolean) => ({
  t: new Date(NOW - daysAgo * DAY).toISOString(),
  ok,
});

describe("uptime log", () => {
  it("appends in time order and drops runs older than the kept days", () => {
    const log = [at(120, true), at(2, true), at(5, false)];
    const next = appendRun(log, at(0, true), 100);
    assert.deepEqual(
      next.map((e) => e.t),
      [at(5, false).t, at(2, true).t, at(0, true).t],
    );
  });

  it("starts a new log from anything that is not a list, and skips malformed entries", () => {
    assert.equal(appendRun(null, at(0, true)).length, 1);
    assert.equal(appendRun([{ t: "never", ok: true }, { ok: 1 }], at(0, false)).length, 1);
  });

  it("gives the share of passed runs per window", () => {
    const log = [at(60, false), at(20, true), at(10, true), at(3, false), at(1, true)];
    const s = summarize(log, NOW);
    assert.equal(s.since, at(60, false).t);
    assert.equal(s.lastFailure, at(3, false).t);
    assert.deepEqual(
      s.windows.map((w) => [w.days, w.runs, w.passed, w.share]),
      [
        [7, 2, 1, 50],
        [30, 4, 3, 75],
        [90, 5, 3, 60],
      ],
    );
  });

  it("answers an empty log without a share", () => {
    const s = summarize([], NOW);
    assert.equal(s.since, null);
    assert.equal(s.last, null);
    assert.ok(s.windows.every((w) => w.runs === 0 && w.share === null));
  });
});
