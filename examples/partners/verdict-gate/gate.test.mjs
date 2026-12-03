import assert from "node:assert/strict";
import { describe, it } from "node:test";
import { decide, decodeJob, decodeVerdict } from "./gate.mjs";

const w = (v) => BigInt(v).toString(16).padStart(64, "0");
const verdictHex = (phase, approvals, deliverable = 7n) =>
  `0x${[phase, 1, approvals, 0, approvals, 100, 200, 0, 5, deliverable, 9].map(w).join("")}`;
const jobHex = (status, client = 0xaan) =>
  `0x${[0x20, 1, client, 0xbb, 0xcc, 0x120, 500, 999, status, 0, 0].map(w).join("")}`;
const read = (status, phase, approvals = 2) => [
  decodeJob(jobHex(status)),
  decodeVerdict(verdictHex(phase, approvals)),
];

describe("verdict gate", () => {
  it("decodes the two views", () => {
    const [job, verdict] = read(3, 5);
    assert.equal(job.status, "Completed");
    assert.equal(job.budget, "500");
    assert.equal(job.provider, `0x${"0".repeat(38)}bb`);
    assert.equal(verdict.phase, "Finalized");
    assert.equal(verdict.approvals, 2);
    assert.equal(verdict.challengeEnds, 200);
  });

  it("releases only an approved, final, paid job", () => {
    assert.equal(decide(...read(3, 5)).decision, "release");
  });

  it("waits while the challenge window is open or a dispute is pending", () => {
    assert.equal(decide(...read(2, 2)).decision, "wait");
    assert.equal(decide(...read(2, 4)).decision, "wait");
    assert.equal(decide(...read(1, 1)).decision, "wait");
  });

  it("refunds a rejected, expired or failed job", () => {
    assert.equal(decide(...read(4, 5)).decision, "refund");
    assert.equal(decide(...read(5, 5)).decision, "refund");
    assert.equal(decide(...read(2, 7)).decision, "refund");
  });

  it("does not treat Finalized alone as approval", () => {
    // Finalized after a rejection: the escrow job is not Completed.
    assert.equal(decide(...read(4, 5, 0)).decision, "refund");
  });

  it("holds when the approved deliverable is not the expected one", () => {
    const [job, verdict] = read(3, 5);
    assert.equal(decide(job, verdict, `0x${w(8)}`).decision, "hold");
    assert.equal(decide(job, verdict, `0x${w(7)}`).decision, "release");
  });

  it("waits on a job that does not exist", () => {
    const job = decodeJob(jobHex(0, 0n));
    assert.equal(decide(job, decodeVerdict(verdictHex(0, 0))).decision, "wait");
  });
});
