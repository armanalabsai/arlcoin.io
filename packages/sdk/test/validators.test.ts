import assert from "node:assert/strict";
import { describe, it } from "node:test";

import type { PublicClient } from "viem";

import {
  SEED_DELAY_BLOCKS,
  VERIFIED_EVALUATORS,
  checkCommitteeDraw,
  drawVerifiedCommittee,
  getValidators,
} from "../src/index.ts";

// The ARL evaluator v9: the earliest block the history reads from.
const ARL = VERIFIED_EVALUATORS[4];
const V1 = "0x00000000000000000000000000000000000000A1";
const V2 = "0x00000000000000000000000000000000000000b2";
const CHALLENGER = "0x00000000000000000000000000000000000000C3";
const HEAD = ARL.fromBlock + 10n;

const log = (eventName: string, args: Record<string, unknown>, n: bigint) => ({
  address: ARL.evaluator,
  eventName,
  args,
  blockNumber: ARL.fromBlock + n,
  logIndex: 0,
  transactionHash: `0x${n.toString(16).padStart(64, "0")}`,
});

function fakeClient() {
  const client = {
    getBlock: (a?: { blockNumber?: bigint }) =>
      Promise.resolve({
        number: a?.blockNumber ?? HEAD,
        timestamp: 1_800_000_000n + (a?.blockNumber ?? HEAD) - ARL.fromBlock,
      }),
    getLogs: () =>
      Promise.resolve([
        log("Staked", { validator: V1, amount: 300n }, 1n),
        log("Staked", { validator: V2, amount: 300n }, 2n),
        log("Accepted", { jobId: 1n, validator: V1, bond: 100n }, 3n),
        log("Accepted", { jobId: 1n, validator: V2, bond: 100n }, 3n),
        log("Voted", { jobId: 1n, validator: V1, approve: true }, 4n),
        log("Voted", { jobId: 1n, validator: V2, approve: false }, 4n),
        log("Slashed", { jobId: 1n, account: V2, amount: 100n }, 5n),
        log("Slashed", { jobId: 1n, account: CHALLENGER, amount: 50n }, 5n),
      ]),
    readContract: (a: { functionName: string; args: readonly [string] }) =>
      Promise.resolve(a.functionName === "stakeOf" ? (a.args[0] === V2 ? 200n : 300n) : 0n),
  };
  return client as unknown as PublicClient;
}

describe("validators", () => {
  it("lists who staked and what each did; a challenger's slash is not a validator's", async () => {
    const v = await getValidators(fakeClient());
    assert.equal(v.block, HEAD);
    assert.deepEqual(
      v.validators.map((r) => [
        r.validator.toLowerCase(),
        r.stake,
        r.accepted,
        r.approved,
        r.rejected,
        r.slashes,
        r.slashed,
      ]),
      [
        [V1.toLowerCase(), "300", 1, 1, 0, 0, "0"],
        [V2.toLowerCase(), "200", 1, 0, 1, 1, "100"],
      ],
    );
    const [first] = v.validators;
    assert.ok(first);
    assert.equal(first.since, 1_800_000_001);
    assert.equal(first.token, "ARL");
  });

  it("keeps a validator's record on each evaluator apart, the current evaluator first", async () => {
    // V1 staked on the retired evaluator, did a job there, withdrew, and staked on the current one.
    const NOW = VERIFIED_EVALUATORS[0];
    assert.equal(NOW.token, "ARL");
    const on = (
      evaluator: string,
      eventName: string,
      args: Record<string, unknown>,
      n: bigint,
    ) => ({
      ...log(eventName, args, n),
      address: evaluator,
    });
    const client = {
      getBlock: (a?: { blockNumber?: bigint }) =>
        Promise.resolve({ number: a?.blockNumber ?? HEAD, timestamp: 1_800_000_000n }),
      getLogs: () =>
        Promise.resolve([
          on(ARL.evaluator, "Staked", { validator: V1, amount: 300n }, 1n),
          on(ARL.evaluator, "Accepted", { jobId: 1n, validator: V1, bond: 100n }, 2n),
          on(ARL.evaluator, "Voted", { jobId: 1n, validator: V1, approve: true }, 3n),
          on(NOW.evaluator, "Staked", { validator: V1, amount: 300n }, 6n),
        ]),
      readContract: (a: { address: string; functionName: string }) =>
        Promise.resolve(a.functionName === "stakeOf" && a.address === NOW.evaluator ? 300n : 0n),
    } as unknown as PublicClient;
    const v = await getValidators(client);
    assert.deepEqual(
      v.validators.map((r) => [r.evaluator, r.stake, r.accepted, r.approved]),
      [
        [NOW.evaluator, "300", 0, 0],
        [ARL.evaluator, "0", 1, 1],
      ],
    );
  });

  it("draws a committee from the stake on the job's evaluator, not on a retired one", async () => {
    const NOW = VERIFIED_EVALUATORS[0];
    const V3 = "0x00000000000000000000000000000000000000d4";
    const staked = (evaluator: string, validator: string, n: bigint) => ({
      ...log("Staked", { validator, amount: 300n }, n),
      address: evaluator,
    });
    const client = {
      getBlock: (a?: { blockNumber?: bigint }) =>
        Promise.resolve({
          number: a?.blockNumber ?? HEAD,
          timestamp: 1_800_000_000n,
          hash: `0x${"ab".repeat(32)}`,
        }),
      getLogs: () =>
        Promise.resolve([
          // V1 was on the retired evaluator first and holds nothing there now.
          staked(ARL.evaluator, V1, 1n),
          staked(NOW.evaluator, V1, 6n),
          staked(NOW.evaluator, V2, 7n),
          staked(NOW.evaluator, V3, 8n),
        ]),
      readContract: (a: { address: string; functionName: string }) =>
        Promise.resolve(a.functionName === "stakeOf" && a.address === NOW.evaluator ? 300n : 0n),
    } as unknown as PublicClient;
    const draw = await drawVerifiedCommittee(
      { ...client, getContractEvents: () => Promise.resolve([{}]) } as unknown as PublicClient,
      {
        specHash: `0x${"11".repeat(32)}`,
        bond: 100n,
        exclude: [],
        job: { jobId: 1n, createdBlock: HEAD - SEED_DELAY_BLOCKS },
      },
    );
    assert.deepEqual(
      draw.candidates.map((c) => [c.validator.toLowerCase(), c.freeStake]).sort(),
      [
        [V1.toLowerCase(), 300n],
        [V2.toLowerCase(), 300n],
        [V3.toLowerCase(), 300n],
      ].sort(),
    );
    assert.equal(draw.committee.length, 3);
  });

  // Security report 2026-12-27: the seed block is fixed by the job, not chosen by the client.
  describe("committee draw bound to the job", () => {
    const NOW = VERIFIED_EVALUATORS[0];
    const VS = [
      V1,
      V2,
      "0x00000000000000000000000000000000000000d4",
      "0x00000000000000000000000000000000000000E5",
    ];
    const CREATED = NOW.fromBlock + 100n;
    const SEED = CREATED + SEED_DELAY_BLOCKS;
    const TOP = SEED + 500n;
    const hashOf = (n: bigint) => `0x${n.toString(16).padStart(64, "0")}`;
    const spec = `0x${"11".repeat(32)}` as const;
    const reads: (bigint | undefined)[] = [];
    const client = (o: { createdIn?: bigint; lateStaker?: string | undefined } = {}) =>
      ({
        getBlock: (a?: { blockNumber?: bigint }) => {
          const n = a?.blockNumber ?? TOP;
          return n > TOP
            ? Promise.reject(new Error("block not found"))
            : Promise.resolve({ number: n, timestamp: 1_800_000_000n, hash: hashOf(n) });
        },
        getLogs: () =>
          Promise.resolve(
            VS.map((v, i) => ({
              ...log("Staked", { validator: v, amount: 300n }, BigInt(i + 1)),
              address: NOW.evaluator,
            })),
          ),
        getContractEvents: (a: { fromBlock: bigint; toBlock: bigint }) =>
          Promise.resolve(
            a.fromBlock === (o.createdIn ?? CREATED) && a.toBlock === a.fromBlock ? [{}] : [],
          ),
        readContract: (a: {
          functionName: string;
          args: readonly [string];
          blockNumber?: bigint;
        }) => {
          if (a.functionName !== "stakeOf") return Promise.resolve(0n);
          reads.push(a.blockNumber);
          // The late staker holds stake at the head and none at the seed block.
          const late = a.args[0] === o.lateStaker && a.blockNumber === SEED;
          return Promise.resolve(late ? 0n : 300n);
        },
      }) as unknown as PublicClient;
    const opts = {
      specHash: spec,
      bond: 100n,
      exclude: [],
      job: { jobId: 7n, createdBlock: CREATED },
    };

    it("seeds the draw with the block a fixed number of blocks after the job's creation", async () => {
      const draw = await drawVerifiedCommittee(client(), opts);
      assert.equal(draw.inputs.blockHash, hashOf(SEED));
      assert.equal(await checkCommitteeDraw(client(), draw.committee, opts), true);
    });

    it("refuses a job that was not created in the block the client names", async () => {
      await assert.rejects(
        checkCommitteeDraw(client({ createdIn: CREATED - 40n }), VS.slice(0, 3) as never, opts),
        /was not created in block/,
      );
    });

    it("refuses while the seed block is not mined", async () => {
      const early = { ...opts, job: { jobId: 7n, createdBlock: TOP } };
      await assert.rejects(
        checkCommitteeDraw(client({ createdIn: TOP }), VS.slice(0, 3) as never, early),
        /not mined yet/,
      );
    });

    it("waits for the seed block when the client draws right after createJob", async () => {
      let asked = 0;
      const base = client();
      const slow = {
        ...base,
        getBlock: (a?: { blockNumber?: bigint }) =>
          a?.blockNumber === SEED && asked++ === 0
            ? Promise.reject(new Error("block not found"))
            : base.getBlock(a),
      } as unknown as PublicClient;
      const draw = await drawVerifiedCommittee(slow, opts);
      assert.equal(draw.inputs.blockHash, hashOf(SEED));
      assert.equal(asked, 2);
    });

    it("reads each candidate's stake at the seed block, so a later staker is not eligible", async () => {
      reads.length = 0;
      const draw = await drawVerifiedCommittee(client({ lateStaker: VS[3] }), opts);
      assert.ok(reads.includes(SEED));
      assert.deepEqual(
        draw.candidates.map((c) => c.validator.toLowerCase()).sort(),
        VS.slice(0, 3)
          .map((v) => v.toLowerCase())
          .sort(),
      );
    });
  });
});
