import assert from "node:assert/strict";
import { describe, it } from "node:test";

import type { PublicClient } from "viem";

import {
  REPUTATION_REGISTRY,
  VERIFIED_EVALUATORS,
  getAgentScore,
  getAgentsByWallet,
  getJobAudit,
  getTrustGraph,
} from "../src/index.ts";

// The ARL evaluator v9: the earliest block the history reads from.
const ARL = VERIFIED_EVALUATORS[4];
const CLIENT_A = "0x00000000000000000000000000000000000000A1";
const CLIENT_B = "0x00000000000000000000000000000000000000b2";
const HEAD = ARL.fromBlock + 120_000n;
const NOW = 1_800_000_000n;
const hash = (n: number) => `0x${n.toString(16).padStart(64, "0")}`;

/** Three jobs: agent 7 approved for A and rejected for B, agent 9 approved for A. */
const JOBS = [
  { jobId: 1n, agent: 7n, client: CLIENT_A, value: 100n, budget: 40n },
  { jobId: 2n, agent: 7n, client: CLIENT_B, value: 0n, budget: 10n },
  { jobId: 3n, agent: 9n, client: CLIENT_A, value: 100n, budget: 5n },
];

function fakeClient() {
  const calls = { logs: 0, jobs: 0 };
  const client = {
    getBlock: (a?: { blockNumber?: bigint }) =>
      Promise.resolve({ number: a?.blockNumber ?? HEAD, timestamp: NOW }),
    getLogs: (a: { address: unknown; fromBlock: bigint }) => {
      calls.logs += 1;
      if (a.fromBlock !== ARL.fromBlock) return Promise.resolve([]);
      if (a.address === REPUTATION_REGISTRY) {
        return Promise.resolve(
          JOBS.map((j) => ({
            address: REPUTATION_REGISTRY,
            eventName: "NewFeedback",
            blockNumber: ARL.fromBlock + j.jobId,
            transactionHash: hash(100 + Number(j.jobId)),
            args: {
              agentId: j.agent,
              clientAddress: ARL.evaluator,
              value: j.value,
              valueDecimals: 0,
              tag1: "arl-verified",
              feedbackHash: hash(Number(j.jobId)),
            },
          })),
        );
      }
      return Promise.resolve(
        JOBS.flatMap((j) => [
          {
            address: ARL.evaluator,
            eventName: "Configured",
            logIndex: 0,
            blockNumber: ARL.fromBlock,
            transactionHash: hash(200 + Number(j.jobId)),
            args: { jobId: j.jobId, providerAgentId: j.agent },
          },
          {
            address: ARL.evaluator,
            eventName: "CommitteeApproved",
            logIndex: 1,
            blockNumber: ARL.fromBlock,
            transactionHash: hash(300 + Number(j.jobId)),
            args: { jobId: j.jobId },
          },
          {
            address: ARL.evaluator,
            eventName: "Finalized",
            logIndex: 0,
            blockNumber: ARL.fromBlock + j.jobId,
            transactionHash: hash(100 + Number(j.jobId)),
            args: { jobId: j.jobId, approved: j.value === 100n, voteHash: hash(Number(j.jobId)) },
          },
        ]),
      );
    },
    readContract: (a: { args: readonly [bigint] }) => {
      calls.jobs += 1;
      const j = JOBS.find((x) => x.jobId === a.args[0]);
      assert.ok(j);
      return Promise.resolve({
        client: j.client,
        budget: j.budget,
        status: j.value === 100n ? 3 : 4,
      });
    },
  };
  return { client: client as unknown as PublicClient, calls };
}

describe("verified history", () => {
  it("scores one agent from the outcomes that are its own", async () => {
    const { client } = fakeClient();
    const r = await getAgentScore(client, 7n);
    assert.equal(r.block, HEAD);
    assert.deepEqual(
      r.outcomes.map((o) => [o.outcome, o.budget]),
      [
        ["completed", "40"],
        ["rejected", "10"],
      ],
    );
    assert.equal(r.score.score_bps, null); // two outcomes: below the minimum of three
    assert.equal((await getAgentScore(client, 8n)).outcomes.length, 0);
  });

  it("draws the trust graph: an edge per client and agent, from one read of the logs", async () => {
    const { client, calls } = fakeClient();
    const g = await getTrustGraph(client);
    assert.equal(g.block, HEAD);
    assert.deepEqual(
      g.agents.map((a) => a.agentId),
      [7n, 9n],
    );
    assert.deepEqual(
      g.edges.map((e) => [e.client.toLowerCase(), e.agentId, e.completed, e.rejected, e.paid.ARL]),
      [
        [CLIENT_A.toLowerCase(), 7n, 1, 0, "40"],
        [CLIENT_B.toLowerCase(), 7n, 0, 1, undefined],
        [CLIENT_A.toLowerCase(), 9n, 1, 0, "5"],
      ],
    );
    // Three 50,000-block ranges, two filters: the logs are read once for every agent.
    assert.equal(calls.logs, 6);
    assert.equal(calls.jobs, 3);
  });

  it("lists a job's events in order, with who acted", async () => {
    const { client } = fakeClient();
    // The job is on the escrow of the evaluator v9: a token name means the current escrow.
    const a = await getJobAudit(client, ARL.escrow, 2n);
    assert.equal((await getJobAudit(client, "ARL", 2n)).entries.length, 0);
    assert.equal(a.block, HEAD);
    assert.deepEqual(
      a.entries.map((e) => [e.event, e.contract]),
      [
        ["Configured", "evaluator"],
        ["CommitteeApproved", "evaluator"],
        ["Finalized", "evaluator"],
      ],
    );
    assert.equal(a.entries[0]?.detail.providerAgentId, "7");
    assert.equal(a.entries[2]?.detail.approved, false);
    assert.match(a.entries.map((e) => e.step).join(" "), /finalized/);
    assert.equal((await getJobAudit(client, "USDC", 2n)).entries.length, 0);
  });
});

describe("verified history, a job that expired after the work was handed in", () => {
  // Agent 11, three expired jobs with a deadline at 1,000,000 and windows of 3,600 + 2 x 86,400:
  // job 1 handed in with the whole span left, job 2 handed in too late for a vote, job 3 never.
  const DEADLINE = 1_000_000n;
  const SPAN = 3_600n + 2n * 86_400n;
  const SUBMIT_BLOCK = new Map<bigint, bigint>([
    [1n, ARL.fromBlock + 7_001n],
    [2n, ARL.fromBlock + 7_002n],
  ]);
  const EXPIRE_BLOCK = ARL.fromBlock + 7_009n;
  const TIME = new Map<bigint, bigint>([
    [ARL.fromBlock + 7_001n, DEADLINE - SPAN],
    [ARL.fromBlock + 7_002n, DEADLINE - SPAN + 1n],
    [EXPIRE_BLOCK, DEADLINE + 60n],
  ]);
  const ids = [1n, 2n, 3n];
  const client = {
    getBlock: (a?: { blockNumber?: bigint }) =>
      Promise.resolve({
        number: a?.blockNumber ?? HEAD,
        timestamp: TIME.get(a?.blockNumber ?? HEAD) ?? NOW,
      }),
    getLogs: (a: { address: unknown; fromBlock: bigint }) => {
      if (a.fromBlock !== ARL.fromBlock || a.address === REPUTATION_REGISTRY)
        return Promise.resolve([]);
      const log = (address: string, eventName: string, block: bigint, args: object, n: number) => ({
        address,
        eventName,
        logIndex: 0,
        blockNumber: block,
        transactionHash: hash(n),
        args,
      });
      return Promise.resolve(
        ids.flatMap((jobId) => [
          log(
            ARL.evaluator,
            "Configured",
            ARL.fromBlock,
            { jobId, providerAgentId: 11n, voteWindow: 3_600n, challengeWindow: 86_400n },
            500 + Number(jobId),
          ),
          log(ARL.evaluator, "CommitteeApproved", ARL.fromBlock, { jobId }, 600 + Number(jobId)),
          ...[SUBMIT_BLOCK.get(jobId)]
            .filter((b) => b !== undefined)
            .map((b) => log(ARL.escrow, "JobSubmitted", b, { jobId }, 700 + Number(jobId))),
          log(ARL.escrow, "JobExpired", EXPIRE_BLOCK, { jobId }, 800 + Number(jobId)),
        ]),
      );
    },
    readContract: () =>
      Promise.resolve({ client: CLIENT_A, budget: 10n, status: 5, expiredAt: DEADLINE }),
  } as unknown as PublicClient;

  it("leaves out the expiry of a job whose work came with the whole span left", async () => {
    const r = await getAgentScore(client, 11n);
    assert.deepEqual(
      r.outcomes.map((o) => [o.job.split(":")[1], o.outcome]),
      [
        ["2", "expired"],
        ["3", "expired"],
      ],
    );
  });
});

describe("agents by wallet, a job configured without an agent (security report 2026-12-27)", () => {
  // The evaluator reads a providerAgentId of 0 as "no agent". The provider of such a job stands
  // behind no agent, and the registry's agent 0 took no verified job through it.
  const PROVIDER = "0x00000000000000000000000000000000000000C3";
  const client = {
    getBlock: (a?: { blockNumber?: bigint }) =>
      Promise.resolve({ number: a?.blockNumber ?? HEAD, timestamp: NOW }),
    getLogs: (a: { address: unknown; fromBlock: bigint }) =>
      Promise.resolve(
        a.fromBlock !== ARL.fromBlock || a.address === REPUTATION_REGISTRY
          ? []
          : [
              {
                address: ARL.escrow,
                eventName: "JobCreated",
                logIndex: 0,
                blockNumber: ARL.fromBlock,
                transactionHash: hash(901),
                args: { jobId: 1n, provider: PROVIDER },
              },
              {
                address: ARL.evaluator,
                eventName: "Configured",
                logIndex: 1,
                blockNumber: ARL.fromBlock,
                transactionHash: hash(902),
                args: { jobId: 1n, providerAgentId: 0n },
              },
            ],
      ),
    // The registry has an agent 0, owned by the same wallet in the worst case.
    readContract: () => Promise.resolve(PROVIDER),
  } as unknown as PublicClient;

  it("lists no agent for the provider of that job", async () => {
    const r = await getAgentsByWallet(client, PROVIDER);
    assert.deepEqual(r.agents, []);
  });
});

describe("agents by wallet, the provider tie (security report 2026-12-27)", () => {
  // The payment guard takes the score of every agent a wallet is listed with. A wallet is listed
  // as an agent's provider only through the agent's latest job whose committee the provider
  // approved: a job that was only configured ties nothing, and a tie ends when the agent's next
  // approved job names another provider.
  const A = "0x00000000000000000000000000000000000000A7";
  const B = "0x00000000000000000000000000000000000000b8";
  const OWNER = "0x00000000000000000000000000000000000000d9";
  const log = (address: string, eventName: string, n: bigint, args: object) => ({
    address,
    eventName,
    logIndex: 0,
    blockNumber: ARL.fromBlock + n,
    transactionHash: hash(1_000 + Number(n)),
    args,
  });
  const chain = (logs: object[]) =>
    ({
      getBlock: (a?: { blockNumber?: bigint }) =>
        Promise.resolve({ number: a?.blockNumber ?? HEAD, timestamp: NOW }),
      getLogs: (a: { address: unknown; fromBlock: bigint }) =>
        Promise.resolve(
          a.fromBlock !== ARL.fromBlock || a.address === REPUTATION_REGISTRY ? [] : logs,
        ),
      readContract: () => Promise.resolve(OWNER),
    }) as unknown as PublicClient;
  const created = (jobId: bigint, provider: string, n: bigint) =>
    log(ARL.escrow, "JobCreated", n, { jobId, provider });
  const configured = (jobId: bigint, n: bigint) =>
    log(ARL.evaluator, "Configured", n, { jobId, providerAgentId: 21n });
  const approved = (jobId: bigint, n: bigint) =>
    log(ARL.evaluator, "CommitteeApproved", n, { jobId });

  it("does not tie a wallet to an agent through a job that was only configured", async () => {
    const r = await getAgentsByWallet(chain([created(1n, A, 1n), configured(1n, 2n)]), A);
    assert.deepEqual(r.agents, []);
  });

  it("ties the provider of the agent's latest approved job, and nobody before it", async () => {
    const logs = [
      created(1n, A, 1n),
      configured(1n, 2n),
      approved(1n, 3n),
      created(2n, B, 4n),
      configured(2n, 5n),
      approved(2n, 6n),
    ];
    assert.deepEqual((await getAgentsByWallet(chain(logs), A)).agents, []);
    assert.deepEqual((await getAgentsByWallet(chain(logs), B)).agents, [
      { agentId: 21n, provider: true, owner: false },
    ]);
  });

  it("keeps the tie of an approved job when a later job is only configured", async () => {
    const logs = [
      created(1n, A, 1n),
      configured(1n, 2n),
      approved(1n, 3n),
      created(2n, B, 4n),
      configured(2n, 5n),
    ];
    assert.deepEqual((await getAgentsByWallet(chain(logs), A)).agents, [
      { agentId: 21n, provider: true, owner: false },
    ]);
    assert.deepEqual((await getAgentsByWallet(chain(logs), B)).agents, []);
  });

  it("still lists an agent for its current owner", async () => {
    const r = await getAgentsByWallet(chain([created(1n, A, 1n), configured(1n, 2n)]), OWNER);
    assert.deepEqual(r.agents, [{ agentId: 21n, provider: false, owner: true }]);
  });
});
