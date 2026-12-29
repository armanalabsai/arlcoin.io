import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { describe, it } from "node:test";

import { ReputationError, reputationScore, type Outcome, type Score } from "../src/index.ts";

const vectors = JSON.parse(
  readFileSync(
    new URL("../../../spec/arl-reputation/v0.1.1/vectors.json", import.meta.url),
    "utf8",
  ),
) as { now: number; cases: { name: string; outcomes: Outcome[]; score: Score }[] };

describe("arl-reputation/1 vectors", () => {
  for (const c of vectors.cases) {
    it(`scores ${c.name}`, () => {
      assert.deepEqual(reputationScore(c.outcomes, vectors.now), c.score);
    });
  }
});

describe("reputation rules", () => {
  const base = vectors.cases.find((c) => c.name === "all-completed");
  assert.ok(base);
  const [first] = base.outcomes;
  assert.ok(first);

  it("refuses duplicate jobs and outcomes from the future", () => {
    assert.throws(() => reputationScore([first, first], vectors.now), ReputationError);
    assert.throws(
      () => reputationScore([{ ...first, final_at: vectors.now + 1 }], vectors.now),
      ReputationError,
    );
  });

  it("caps one client so it cannot buy a score", () => {
    const wash = vectors.cases.find((c) => c.name === "wash-client-capped");
    assert.ok(wash);
    // 20 large completed jobs from one client, three rejections from three others: the client is
    // held to a quarter of the weight, so the score is 25 %, not ~100 %.
    assert.equal(wash.score.score_bps, 2500);
  });

  it("caps every client, also when two of them are dominant (security report 2026-12-28)", () => {
    const wash = vectors.cases.find((c) => c.name === "wash-client-capped");
    assert.ok(wash);
    // The same history with the dominant client's jobs repeated under a second address. Measured
    // against each other's uncapped weight, the two held almost all of the result between them.
    // With every client held to a quarter, the two count for half and the three rejections for
    // the other half.
    const heavy = wash.outcomes.filter((o) => o.outcome === "completed");
    const second = heavy.map((o, i) => ({
      ...o,
      client: "0x00000000000000000000000000000000000000ee",
      job: `${o.job}-second-${i}`,
    }));
    const score = reputationScore([...wash.outcomes, ...second], vectors.now);
    assert.equal(score.clients, 5);
    assert.equal(score.score_bps, 5000);
  });

  it("keeps the earlier rule below four clients, where a quarter each cannot hold", () => {
    // Twenty completed jobs from one client and one rejection from another: the dominant client
    // is cut to a third of the other's weight, a quarter of the result.
    const wash = vectors.cases.find((c) => c.name === "wash-client-capped");
    assert.ok(wash);
    const heavy = wash.outcomes.filter((o) => o.outcome === "completed");
    const other = wash.outcomes.find((o) => o.outcome === "rejected");
    assert.ok(other);
    assert.equal(reputationScore([...heavy, other], vectors.now).score_bps, 2500);
  });

  it("never publishes a score below the minimum history", () => {
    const short = vectors.cases.find((c) => c.name === "too-little-history");
    assert.ok(short);
    assert.equal(short.score.score_bps, null);
  });
});
