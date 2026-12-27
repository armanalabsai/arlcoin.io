import assert from "node:assert/strict";
import { describe, it } from "node:test";

import {
  outcomesFromChain,
  reputationScore,
  type EvaluatorLogs,
  type FeedbackRecord,
  type JobRecord,
} from "../src/index.ts";

const EVAL = "0xb4e5957Db8A5718c5ed30249570dB11CD7A3d6b0";
const ESCROW = "0xa45f9eCC89444CbDdF84A17c0ff520C56Bea735f";
const AGENT = 42n;
const h = (n: number) => `0x${n.toString(16).padStart(64, "0")}` as const;
const client = (n: number) => `0x${n.toString(16).padStart(40, "0")}` as const;
const ARL = 10n ** 18n;

function logs(over: Partial<EvaluatorLogs> = {}): EvaluatorLogs {
  return {
    evaluator: EVAL,
    escrow: ESCROW,
    token: "ARL",
    configured: [1n, 2n, 3n, 4n, 5n, 6n].map((jobId) => ({ jobId, providerAgentId: AGENT })),
    committeeApproved: [1n, 2n, 3n, 4n, 5n],
    unbound: [],
    finalized: [
      { jobId: 1n, voteHash: h(1) },
      { jobId: 2n, voteHash: h(2) },
    ],
    disputed: [2n],
    failed: [4n],
    ...over,
  };
}

const feedback = (
  n: number,
  value: bigint,
  over: Partial<FeedbackRecord> = {},
): FeedbackRecord => ({
  evaluator: EVAL,
  agentId: AGENT,
  value,
  valueDecimals: 0,
  tag1: "arl-verified",
  feedbackHash: h(n),
  timestamp: 1_000 + n,
  ...over,
});

const jobs: JobRecord[] = [
  { escrow: ESCROW, jobId: 1n, client: client(1), budget: 100n * ARL, status: "Completed" },
  { escrow: ESCROW, jobId: 2n, client: client(2), budget: 50n * ARL, status: "Rejected" },
  {
    escrow: ESCROW,
    jobId: 3n,
    client: client(3),
    budget: 10n * ARL,
    status: "Expired",
    expiredAt: 2_000,
  },
  {
    escrow: ESCROW,
    jobId: 4n,
    client: client(3),
    budget: 10n * ARL,
    status: "Expired",
    expiredAt: 2_100,
  },
  { escrow: ESCROW, jobId: 5n, client: client(3), budget: 10n * ARL, status: "Funded" },
  {
    escrow: ESCROW,
    jobId: 6n,
    client: client(3),
    budget: 10n * ARL,
    status: "Expired",
    expiredAt: 2_200,
  },
];

describe("arl-reputation/1 read path", () => {
  it("joins evaluator feedback to jobs and adds jobs the agent took and let expire", () => {
    const { outcomes, skipped } = outcomesFromChain(
      AGENT,
      [feedback(1, 100n), feedback(2, 0n)],
      [logs()],
      jobs,
    );
    assert.deepEqual(skipped, []);
    assert.deepEqual(
      outcomes.map((o) => [
        o.job.split(":")[1],
        o.outcome,
        o.client,
        o.budget,
        o.final_at,
        o.disputed,
      ]),
      [
        ["1", "completed", client(1), (100n * ARL).toString(), 1_001, false],
        ["2", "rejected", client(2), (50n * ARL).toString(), 1_002, true],
        // job 3: took the job, refunded after the deadline. job 4: the committee failed (excluded).
        // job 5: still funded. job 6: the agent never approved the committee (never took it).
        ["3", "expired", client(3), (10n * ARL).toString(), 2_000, false],
      ],
    );
    const score = reputationScore(outcomes, 3_000);
    assert.equal(score.outcomes, 3);
    assert.equal(score.completed, 1);
  });

  it("counts only the deployed evaluators' arl-verified feedback for this agent", () => {
    const others = [
      feedback(1, 100n, { evaluator: client(99) }), // anyone else writing feedback
      feedback(1, 100n, { tag1: "starred" }),
      feedback(1, 100n, { agentId: 7n }),
      feedback(1, 100n, { revoked: true }),
    ];
    const { outcomes } = outcomesFromChain(AGENT, others, [logs({ committeeApproved: [] })], jobs);
    assert.deepEqual(outcomes, []);
  });

  it("reports feedback it cannot join instead of guessing", () => {
    const { outcomes, skipped } = outcomesFromChain(
      AGENT,
      [feedback(9, 100n), feedback(1, 50n), feedback(1, 100n), feedback(1, 100n, { timestamp: 5 })],
      [logs({ committeeApproved: [] })],
      jobs,
    );
    assert.equal(outcomes.length, 1);
    assert.deepEqual(
      skipped.map((s) => s.reason),
      ["0 finalized jobs carry this vote hash", "value is not 100 or 0", "job 1 already counted"],
    );
  });

  it("skips a job configured for another agent", () => {
    const { outcomes, skipped } = outcomesFromChain(
      AGENT,
      [feedback(1, 100n)],
      [logs({ configured: [{ jobId: 1n, providerAgentId: 8n }], committeeApproved: [] })],
      jobs,
    );
    assert.deepEqual(outcomes, []);
    assert.match(skipped[0]?.reason ?? "", /not configured for this agent/);
  });

  it("keeps every outcome when jobs share a vote hash, joining each record by its transaction", () => {
    // Two rejected jobs of the same agent with identical committee votes share one vote hash.
    const tx = (n: number) => `0x${(n + 100).toString(16).padStart(64, "0")}` as const;
    const ev = logs({
      committeeApproved: [1n, 2n, 5n],
      finalized: [
        { jobId: 1n, voteHash: h(9), tx: tx(1) },
        { jobId: 2n, voteHash: h(9), tx: tx(2) },
        { jobId: 5n, voteHash: h(5), tx: tx(5) },
      ],
      disputed: [],
      failed: [],
    });
    const fb = [
      feedback(9, 0n, { tx: tx(1) }),
      feedback(9, 0n, { tx: tx(2) }),
      feedback(5, 100n, { tx: tx(5) }),
    ];
    const allJobs: JobRecord[] = [
      ...jobs.filter((j) => j.jobId === 1n || j.jobId === 2n),
      { escrow: ESCROW, jobId: 5n, client: client(5), budget: 100n * ARL, status: "Completed" },
    ];
    const { outcomes, skipped } = outcomesFromChain(AGENT, fb, [ev], allJobs);
    assert.deepEqual(skipped, []);
    assert.deepEqual(outcomes.map((o) => [o.job.split(":")[1], o.outcome]).sort(), [
      ["1", "rejected"],
      ["2", "rejected"],
      ["5", "completed"],
    ]);
  });

  it("does not let a later job with the same vote hash hide an earlier rejection", () => {
    const tx = (n: number) => `0x${n.toString(16).padStart(64, "0")}` as const;
    const ev = logs({
      configured: [
        { jobId: 1n, providerAgentId: AGENT },
        { jobId: 2n, providerAgentId: 99n },
      ],
      committeeApproved: [1n, 2n],
      finalized: [
        { jobId: 1n, voteHash: h(7), tx: tx(11) },
        { jobId: 2n, voteHash: h(7), tx: tx(12) },
      ],
      disputed: [],
      failed: [],
    });
    const { outcomes } = outcomesFromChain(AGENT, [feedback(7, 0n, { tx: tx(11) })], [ev], jobs);
    assert.deepEqual(
      outcomes.map((o) => o.outcome),
      ["rejected"],
    );
  });

  describe("several settlements in one transaction (a batch finalizer)", () => {
    const BATCH = `0x${"b".repeat(64)}` as const;
    const twoJobs: JobRecord[] = jobs.filter((j) => j.jobId === 1n || j.jobId === 2n);

    it("keeps both rejections of one agent that share a vote hash", () => {
      // finalize(1) then finalize(2) from one contract call: Finalized, feedback, Finalized, feedback.
      const ev = logs({
        committeeApproved: [1n, 2n],
        finalized: [
          { jobId: 1n, voteHash: h(9), tx: BATCH, logIndex: 3 },
          { jobId: 2n, voteHash: h(9), tx: BATCH, logIndex: 8 },
        ],
        disputed: [],
        failed: [],
      });
      const fb = [
        feedback(9, 0n, { tx: BATCH, logIndex: 5 }),
        feedback(9, 0n, { tx: BATCH, logIndex: 10 }),
      ];
      const { outcomes, skipped } = outcomesFromChain(AGENT, fb, [ev], twoJobs);
      assert.deepEqual(skipped, []);
      assert.deepEqual(outcomes.map((o) => [o.job.split(":")[1], o.outcome]).sort(), [
        ["1", "rejected"],
        ["2", "rejected"],
      ]);
    });

    it("gives the same outcomes as finalizing the two jobs in separate transactions", () => {
      const fin = (tx1: `0x${string}`, tx2: `0x${string}`) =>
        logs({
          committeeApproved: [1n, 2n],
          finalized: [
            { jobId: 1n, voteHash: h(9), tx: tx1, logIndex: 3 },
            { jobId: 2n, voteHash: h(9), tx: tx2, logIndex: 8 },
          ],
          disputed: [],
          failed: [],
        });
      const fb = (tx1: `0x${string}`, tx2: `0x${string}`) => [
        feedback(9, 0n, { tx: tx1, logIndex: 5 }),
        feedback(9, 0n, { tx: tx2, logIndex: 10 }),
      ];
      const batch = outcomesFromChain(AGENT, fb(BATCH, BATCH), [fin(BATCH, BATCH)], twoJobs);
      const apart = outcomesFromChain(AGENT, fb(h(71), h(72)), [fin(h(71), h(72))], twoJobs);
      assert.deepEqual(batch.outcomes, apart.outcomes);
      assert.equal(reputationScore(batch.outcomes, 5_000).rejected, 2);
    });

    it("joins a record to its own job when another agent's job shares the hash and the transaction", () => {
      const ev = logs({
        configured: [
          { jobId: 1n, providerAgentId: 99n },
          { jobId: 2n, providerAgentId: AGENT },
        ],
        committeeApproved: [1n, 2n],
        finalized: [
          { jobId: 1n, voteHash: h(9), tx: BATCH, logIndex: 3 },
          { jobId: 2n, voteHash: h(9), tx: BATCH, logIndex: 8 },
        ],
        disputed: [],
        failed: [],
      });
      // Only this agent's record is passed in; the other agent's sits at log 5.
      const { outcomes, skipped } = outcomesFromChain(
        AGENT,
        [feedback(9, 0n, { tx: BATCH, logIndex: 10 })],
        [ev],
        twoJobs,
      );
      assert.deepEqual(skipped, []);
      assert.deepEqual(
        outcomes.map((o) => o.job.split(":")[1]),
        ["2"],
      );
    });

    it("skips a settlement whose feedback write failed and still joins the next one", () => {
      // Job 1 finalized without feedback (the registry refused it); job 2 follows in the batch.
      const ev = logs({
        committeeApproved: [1n, 2n],
        finalized: [
          { jobId: 1n, voteHash: h(9), tx: BATCH, logIndex: 3 },
          { jobId: 2n, voteHash: h(9), tx: BATCH, logIndex: 8 },
        ],
        disputed: [],
        failed: [],
      });
      const { outcomes } = outcomesFromChain(
        AGENT,
        [feedback(9, 0n, { tx: BATCH, logIndex: 10 })],
        [ev],
        twoJobs,
      );
      assert.deepEqual(
        outcomes.map((o) => o.job.split(":")[1]),
        ["2"],
      );
    });

    it("leaves the records out, and says so, when log positions are missing", () => {
      const ev = logs({
        committeeApproved: [1n, 2n],
        finalized: [
          { jobId: 1n, voteHash: h(9), tx: BATCH },
          { jobId: 2n, voteHash: h(9), tx: BATCH },
        ],
        disputed: [],
        failed: [],
      });
      const { outcomes, skipped } = outcomesFromChain(
        AGENT,
        [feedback(9, 0n, { tx: BATCH }), feedback(9, 0n, { tx: BATCH })],
        [ev],
        twoJobs,
      );
      assert.deepEqual(outcomes, []);
      assert.equal(skipped.length, 2);
      assert.match(skipped[0]?.reason ?? "", /2 finalized jobs carry this vote hash/);
    });
  });
});

// Security report 2026-12-14 (H-03): an owner that approved the evaluator makes the registry
// refuse the feedback; the settlement still counts, from the escrow's status.
describe("outcomesFromChain, feedback the registry refused", () => {
  it("counts a settled job without a feedback record from its escrow status", () => {
    const ev = logs({
      finalized: [
        { jobId: 1n, voteHash: h(1), timestamp: 5_000 },
        { jobId: 2n, voteHash: h(2), timestamp: 6_000 },
      ],
    });
    // Only job 1's approval reached the registry; job 2's rejection was refused.
    const { outcomes } = outcomesFromChain(AGENT, [feedback(1, 100n)], [ev], jobs);
    assert.deepEqual(
      outcomes.filter((o) => o.job.endsWith(":2")).map((o) => [o.outcome, o.final_at]),
      [["rejected", 6_000]],
    );
    assert.equal(outcomes.filter((o) => o.job.endsWith(":1")).length, 1);
  });

  it("says so when the settlement time is missing", () => {
    const { outcomes, skipped } = outcomesFromChain(AGENT, [feedback(1, 100n)], [logs()], jobs);
    assert.equal(
      outcomes.some((o) => o.job.endsWith(":2")),
      false,
    );
    assert.ok(skipped.some((x) => /without a Finalized time/.test(x.reason)));
  });
});

describe("outcomesFromChain, agent id 0", () => {
  // The evaluator reads a providerAgentId of 0 as "no agent": it binds nothing and writes no
  // feedback. A job configured with 0 is a job without an agent, so the escrow-status fallback
  // must not give it to the registry's agent 0 (security report 2026-12-26).
  const noAgent = (over: Partial<EvaluatorLogs> = {}) =>
    logs({
      configured: [1n, 2n, 3n, 4n, 5n, 6n].map((jobId) => ({ jobId, providerAgentId: 0n })),
      finalized: [
        { jobId: 1n, voteHash: h(1), timestamp: 5_000 },
        { jobId: 2n, voteHash: h(2), timestamp: 6_000 },
      ],
      ...over,
    });

  it("gives agent 0 no outcome from jobs that were configured without an agent", () => {
    const { outcomes, skipped } = outcomesFromChain(0n, [], [noAgent()], jobs);
    assert.deepEqual(outcomes, []);
    assert.ok(skipped.some((x) => /without an agent/.test(x.reason)));
  });

  it("still counts the same jobs for the agent they name", () => {
    const { outcomes } = outcomesFromChain(
      AGENT,
      [],
      [logs(noAgent({ configured: logs().configured }))],
      jobs,
    );
    assert.ok(outcomes.length > 0);
  });
});

describe("outcomesFromChain, a job that expired after the work was handed in", () => {
  // The escrow ends as Expired whoever let the deadline pass. A provider who handed the work in
  // with the whole vote and challenge time left did its part: a committee that never accepted or
  // a dispute nobody ruled on is not the provider's missed deadline (security report 2026-12-26).
  const handedIn = (jobId: bigint) =>
    jobs.map((j) => (j.jobId === jobId ? { ...j, handedInOnTime: true } : j));

  it("counts an expiry when the work was not handed in on time", () => {
    const { outcomes } = outcomesFromChain(AGENT, [], [logs()], jobs);
    assert.ok(outcomes.some((o) => o.job.endsWith(":3") && o.outcome === "expired"));
  });

  it("does not count an expiry when the work was handed in on time", () => {
    const { outcomes, skipped } = outcomesFromChain(AGENT, [], [logs()], handedIn(3n));
    assert.equal(
      outcomes.some((o) => o.job.endsWith(":3")),
      false,
    );
    assert.ok(skipped.some((x) => x.what === "job 3" && /handed in on time/.test(x.reason)));
  });
});

describe("a rejection the registry refused at settlement and retryFeedback wrote later", () => {
  const tx = (n: number) => `0x${n.toString(16).padStart(64, "0")}` as const;
  const SETTLE = tx(21);
  const RETRY = tx(22);
  const twoJobs: JobRecord[] = jobs.filter((j) => j.jobId === 1n || j.jobId === 2n);
  const base = {
    committeeApproved: [1n, 2n],
    disputed: [],
    failed: [],
  };
  const settledOnly = logs({
    ...base,
    configured: [{ jobId: 2n, providerAgentId: AGENT }],
    finalized: [{ jobId: 2n, voteHash: h(5), tx: SETTLE, logIndex: 3, timestamp: 1_500 }],
  });
  const retried = { ...settledOnly, retried: [{ jobId: 2n, tx: RETRY, logIndex: 6 }] };
  const record = feedback(5, 0n, { tx: RETRY, logIndex: 5 });

  it("counts the retried record as the job's rejection", () => {
    const { outcomes, skipped } = outcomesFromChain(AGENT, [record], [retried], twoJobs);
    assert.deepEqual(skipped, []);
    assert.deepEqual(
      outcomes.map((o) => [o.job.split(":")[1], o.outcome]),
      [["2", "rejected"]],
    );
  });

  it("keeps the rejection from escrow status when the retry event was not read", () => {
    const { outcomes } = outcomesFromChain(AGENT, [record], [settledOnly], twoJobs);
    assert.deepEqual(
      outcomes.map((o) => [o.job.split(":")[1], o.outcome]),
      [["2", "rejected"]],
    );
  });

  it("gives the same score before and after the retry", () => {
    const before = outcomesFromChain(AGENT, [], [settledOnly], twoJobs).outcomes;
    const after = outcomesFromChain(AGENT, [record], [retried], twoJobs).outcomes;
    assert.equal(reputationScore(before, 5_000).rejected, 1);
    assert.equal(reputationScore(after, 5_000).rejected, 1);
  });

  it("drops neither job when a retry and another job's settlement share hash and transaction", () => {
    const BOTH = tx(23);
    const ev = logs({
      ...base,
      configured: [
        { jobId: 1n, providerAgentId: AGENT },
        { jobId: 2n, providerAgentId: AGENT },
      ],
      finalized: [
        { jobId: 2n, voteHash: h(5), tx: SETTLE, logIndex: 3, timestamp: 1_500 },
        { jobId: 1n, voteHash: h(5), tx: BOTH, logIndex: 3, timestamp: 1_600 },
      ],
      retried: [{ jobId: 2n, tx: BOTH, logIndex: 9 }],
    });
    const fb = [
      feedback(5, 100n, { tx: BOTH, logIndex: 4 }),
      feedback(5, 0n, { tx: BOTH, logIndex: 8 }),
    ];
    const { outcomes, skipped } = outcomesFromChain(AGENT, fb, [ev], twoJobs);
    assert.deepEqual(skipped, []);
    assert.deepEqual(outcomes.map((o) => [o.job.split(":")[1], o.outcome]).sort(), [
      ["1", "completed"],
      ["2", "rejected"],
    ]);
  });
});
