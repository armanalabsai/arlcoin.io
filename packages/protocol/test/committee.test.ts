import { strict as assert } from "node:assert";
import { describe, it } from "node:test";

import type { Address, Hex } from "viem";

import {
  CommitteeDrawError,
  checkDraw,
  drawCommittee,
  drawSeed,
  eligible,
  type DrawCandidate,
  type DrawInputs,
} from "../src/committee.ts";

const A = (n: number): Address => `0x${n.toString(16).padStart(40, "0")}`;
const H = (n: number): Hex => `0x${n.toString(16).padStart(64, "0")}`;
const ARL = 10n ** 18n;

const candidates: DrawCandidate[] = Array.from({ length: 10 }, (_, k) => ({
  validator: A(k + 1),
  freeStake: (k % 3 === 0 ? 50n : 300n) * ARL,
}));

const inputs: DrawInputs = {
  chainId: 8453,
  evaluator: "0xb4e5957Db8A5718c5ed30249570dB11CD7A3d6b0",
  jobId: 7n,
  blockHash: H(77),
  size: 3,
  minFreeStake: 100n * ARL,
  exclude: [A(2)],
};

describe("arl-committee-draw/2", () => {
  it("draws only validators with enough free stake, never an excluded party", () => {
    const pool = eligible(candidates, inputs);
    // 1, 4, 7, 10 hold 50 ARL; 2 is excluded.
    assert.deepEqual(pool, [A(3), A(5), A(6), A(8), A(9)]);
    const c = drawCommittee(candidates, inputs);
    assert.equal(c.length, 3);
    assert.equal(new Set(c).size, 3);
    for (const m of c) assert.ok(pool.includes(m));
  });

  it("is deterministic, ignores input order, and changes with the block hash", () => {
    const a = drawCommittee(candidates, inputs);
    const b = drawCommittee([...candidates].reverse(), inputs);
    assert.deepEqual(a, b);
    const seen = new Set<string>();
    for (let k = 0; k < 20; k++)
      seen.add(drawCommittee(candidates, { ...inputs, blockHash: H(k) }).join());
    assert.ok(seen.size > 5, "different blocks should give different committees");
  });

  // Security report 2026-12-27: the spec hash reaches the chain at configure, after the seed block
  // is public, so a client could try spec hashes until the draw suited it. The seed names the
  // job, which exists before the seed block, and nothing chosen later.
  it("seeds the draw with the job, not with anything chosen after the seed block", () => {
    assert.notEqual(drawSeed(inputs), drawSeed({ ...inputs, jobId: 8n }));
    const later = { ...inputs, specHash: H(3) };
    assert.equal(drawSeed(later), drawSeed(inputs));
    assert.deepEqual(drawCommittee(candidates, later), drawCommittee(candidates, inputs));
  });

  it("checks a proposed committee against the rule", () => {
    const c = drawCommittee(candidates, inputs);
    assert.equal(checkDraw(c, candidates, inputs), true);
    assert.equal(checkDraw([...c].reverse(), candidates, inputs), false);
    assert.equal(checkDraw(c, candidates, { ...inputs, size: 9 }), false);
  });

  it("refuses a draw with more seats than eligible validators", () => {
    assert.throws(() => drawCommittee(candidates, { ...inputs, size: 6 }), CommitteeDrawError);
    assert.throws(() => drawCommittee(candidates, { ...inputs, size: 0 }), CommitteeDrawError);
  });
});
