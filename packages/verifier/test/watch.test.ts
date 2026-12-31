import assert from "node:assert/strict";
import { describe, it } from "node:test";

import type { PublicClient } from "viem";

import {
  acceptProblem,
  defaultMaxBond,
  DEFAULT_ACCEPT_POLICY,
  canonicalHash,
  decideOrFail,
  DEFAULT_RUN_POLICY,
  MAX_INPUTS,
  parseSpec,
  runPolicyFromEnv,
  runProblem,
  specHash,
  voteSpec,
  type ReexecSpec,
  type WatchDeps,
} from "../src/index.ts";

const spec = parseSpec({
  version: "arl-reexec/1",
  container_digest: `docker.io/library/node@sha256:${"a".repeat(64)}`,
  inputs: [],
  command: ["node", "-e", "1"],
  workdir: ".",
  env: {},
  outputs: ["result.json"],
  limits: { seconds: 60, memory_mb: 256, cpus: 1 },
  verifier_digest: `sha256:${"c".repeat(64)}`,
});
const swapped = { ...spec, command: ["node", "-e", "2"] } as ReexecSpec;
const HASH = specHash(spec);
const D = `0x${"d".repeat(64)}` as const;

/** A fetcher serving `served` at any URI, as a spec host would. */
const serving = (served: ReexecSpec) => ({
  file: () => Promise.resolve(Buffer.from(JSON.stringify(served))),
});

describe("keeper: the spec a vote runs", () => {
  it("uses the spec saved at accept time, not a swapped one served later", async () => {
    const s = await voteSpec(spec, "https://example.com/spec.json", HASH, serving(swapped));
    assert.deepEqual(s, spec);
  });

  it("fetches when nothing was saved, and only accepts a spec matching the committed hash", async () => {
    assert.deepEqual(
      await voteSpec(undefined, "https://example.com/spec.json", HASH, serving(spec)),
      spec,
    );
    assert.equal(
      await voteSpec(undefined, "https://example.com/spec.json", HASH, serving(swapped)),
      null,
    );
  });
});

describe("keeper: a vote that cannot be computed", () => {
  const deps = (now: bigint) =>
    ({
      client: { getBlock: () => Promise.resolve({ timestamp: now }) } as unknown as PublicClient,
      exec: {},
    }) as unknown as WatchDeps;

  it("retries while the vote window leaves time", async () => {
    assert.equal(await decideOrFail(deps(100n), 1_000n, null, HASH, D), null);
  });

  it("votes to reject, with the failure as evidence, near the end of the vote window", async () => {
    const d = await decideOrFail(deps(800n), 1_000n, null, HASH, D);
    assert.ok(d);
    assert.equal(d.approve, false);
    assert.match(d.reason, /re-execution failed/);
    assert.notEqual(d.evidence, `0x${"0".repeat(64)}`);
    assert.equal(
      d.evidence,
      canonicalHash({
        error: "re-execution failed",
        reason: "no spec matching the job's specHash is available",
      }),
    );
  });
});

describe("keeper: work handed in that nobody has voted on yet", () => {
  // Security report 2026-12-29: before the vote opened, a re-execution that kept failing was
  // retried for ever and never became a vote, so the member was slashed as absent. The first
  // vote opens the window, and it only fits until `lastFit` (the deadline less the vote window
  // and two challenge windows), so that moment is the keeper's deadline while no vote is open.
  const deps = (now: bigint) =>
    ({
      client: { getBlock: () => Promise.resolve({ timestamp: now }) } as unknown as PublicClient,
      exec: {},
    }) as unknown as WatchDeps;

  it("retries while a first vote still fits", async () => {
    assert.equal(await decideOrFail(deps(100n), 0n, null, HASH, D, 1_000n), null);
  });

  it("votes to reject shortly before a first vote no longer fits", async () => {
    const d = await decideOrFail(deps(800n), 0n, null, HASH, D, 1_000n);
    assert.ok(d);
    assert.equal(d.approve, false);
    assert.match(d.reason, /re-execution failed/);
  });

  it("stops a run that would pass that moment and votes to reject", async () => {
    const slow = parseSpec({
      ...JSON.parse(JSON.stringify(spec)),
      inputs: [
        { kind: "file", path: "in.bin", url: "https://example.com/in.bin", sha256: "e".repeat(64) },
      ],
    });
    const hanging = {
      client: { getBlock: () => Promise.resolve({ timestamp: 699n }) } as unknown as PublicClient,
      exec: {
        fetcher: {
          file: () => new Promise<Buffer>(() => undefined),
          git: () => new Promise<void>(() => undefined),
        },
        runner: { run: () => Promise.reject(new Error("must not run")) },
      },
    } as unknown as WatchDeps;
    const d = await decideOrFail(hanging, 0n, slow, specHash(slow), D, 1_000n);
    assert.ok(d);
    assert.equal(d.approve, false);
    assert.match(d.reason, /did not finish within 1 s/);
  });

  it("keeps retrying when the caller gives no such moment", async () => {
    assert.equal(await decideOrFail(deps(800n), 0n, null, HASH, D), null);
  });
});

describe("keeper: the largest run a validator re-executes", () => {
  // Security report 2026-12-29: a spec names its own limits, up to an hour, 64 GiB and 64 CPUs,
  // and a validator ran whatever it was sent.
  it("takes an ordinary spec", () => {
    assert.equal(runProblem(spec, DEFAULT_RUN_POLICY), null);
  });

  it("refuses a spec that asks for more time, memory or CPUs than the validator gives", () => {
    const limits = (change: Partial<ReexecSpec["limits"]>) =>
      runProblem({ limits: { ...spec.limits, ...change } }, DEFAULT_RUN_POLICY) ?? "";
    assert.match(limits({ seconds: 3_600 }), /longer run/);
    assert.match(limits({ memory_mb: 65_536 }), /more memory/);
    assert.match(limits({ cpus: 64 }), /more CPUs/);
  });

  it("reads the operator's limits from the environment", () => {
    assert.deepEqual(runPolicyFromEnv({}), DEFAULT_RUN_POLICY);
    assert.deepEqual(
      runPolicyFromEnv({
        ARL_MAX_RUN_SECONDS: "1200",
        ARL_MAX_RUN_MEMORY_MB: "4096",
        ARL_MAX_RUN_CPUS: "4",
      }),
      { maxSeconds: 1_200, maxMemoryMb: 4_096, maxCpus: 4 },
    );
    assert.throws(() => runPolicyFromEnv({ ARL_MAX_RUN_SECONDS: "ten" }), /ARL_MAX_RUN_SECONDS/);
    assert.throws(() => runPolicyFromEnv({ ARL_MAX_RUN_CPUS: "0" }), /ARL_MAX_RUN_CPUS/);
  });

  it("follows the operator's own limits", () => {
    const policy = { maxSeconds: 3_600, maxMemoryMb: 65_536, maxCpus: 64 };
    assert.equal(
      runProblem({ limits: { seconds: 3_600, memory_mb: 65_536, cpus: 64 } }, policy),
      null,
    );
  });
});

describe("keeper: a job that would outlast the vote window", () => {
  // One input whose server accepts the connection and never answers (security report
  // 2026-11-20): the keeper must still vote before the window closes, not hang and be slashed.
  const slow = parseSpec({
    ...JSON.parse(JSON.stringify(spec)),
    inputs: [
      { kind: "file", path: "in.bin", url: "https://example.com/in.bin", sha256: "e".repeat(64) },
    ],
  });
  let fetches = 0;
  const hanging = (now: bigint) =>
    ({
      client: { getBlock: () => Promise.resolve({ timestamp: now }) } as unknown as PublicClient,
      exec: {
        fetcher: {
          file: () => {
            fetches += 1;
            return new Promise<Buffer>(() => undefined);
          },
          git: () => new Promise<void>(() => undefined),
        },
        runner: { run: () => Promise.reject(new Error("must not run")) },
      },
    }) as unknown as WatchDeps;

  it("votes to reject at the job's deadline instead of hanging", async () => {
    const d = await decideOrFail(hanging(699n), 1_000n, slow, specHash(slow), D);
    assert.equal(fetches, 1);
    assert.ok(d);
    assert.equal(d.approve, false);
    assert.match(d.reason, /did not finish within 1 s/);
  });

  it("votes at once when no time is left to re-execute", async () => {
    const d = await decideOrFail(hanging(750n), 1_000n, slow, specHash(slow), D);
    assert.ok(d);
    assert.match(d.reason, /no time left/);
  });

  it("refuses a spec with more inputs than a job can fetch in time", () => {
    const many = Array.from({ length: MAX_INPUTS + 1 }, (_, i) => ({
      kind: "file",
      path: `in${String(i)}.bin`,
      url: "https://example.com/in.bin",
      sha256: "e".repeat(64),
    }));
    assert.throws(
      () => parseSpec({ ...JSON.parse(JSON.stringify(spec)), inputs: many }),
      /at most 32 inputs/,
    );
  });
});

describe("keeper: which jobs a validator accepts", () => {
  const NOW = 1_800_000_000n;
  const ARL = 10n ** 18n;
  const CLIENT = "0x1111111111111111111111111111111111111111" as const;
  const job = {
    client: CLIENT,
    budget: 250n * ARL,
    expiredAt: NOW + 7n * 86_400n,
    voteWindow: 6n * 3_600n,
    challengeWindow: 86_400n,
    voteEnds: 0n,
    bond: 100n * ARL,
    bondFollowsBudget: true,
  };

  it("accepts an ordinary job", () => {
    assert.equal(acceptProblem(job, DEFAULT_ACCEPT_POLICY, NOW), null);
  });

  it("refuses a near-empty job, a far deadline, a short vote window and a large bond", () => {
    const refuse = (change: Partial<typeof job>) =>
      acceptProblem({ ...job, ...change }, DEFAULT_ACCEPT_POLICY, NOW);
    assert.match(refuse({ budget: 1n }) ?? "", /budget/);
    assert.match(refuse({ expiredAt: NOW + 365n * 86_400n }) ?? "", /deadline/);
    assert.match(refuse({ voteWindow: 600n }) ?? "", /vote window/);
    assert.match(refuse({ bond: 101n * ARL, budget: 1_010n * ARL }) ?? "", /bond/);
  });

  // Report 2026-12-29: a job was accepted seconds before its last possible vote, and an accepted
  // member that does not vote in time loses its bond.
  it("refuses a job that leaves too little time to re-execute and vote", () => {
    const check = (change: Partial<typeof job>, policy = DEFAULT_ACCEPT_POLICY) =>
      acceptProblem({ ...job, ...change }, policy, NOW);
    const need = DEFAULT_ACCEPT_POLICY.minTimeToVote;
    assert.match(check({ voteEnds: NOW + need - 1n }) ?? "", /time/);
    assert.match(check({ voteEnds: NOW - 1n }) ?? "", /time/);
    assert.equal(check({ voteEnds: NOW + need }), null);
    // No vote yet: the first one must fit before the vote window and two challenge windows.
    const lastFit = (left: bigint) => NOW + left + job.voteWindow + 2n * job.challengeWindow;
    assert.match(check({ expiredAt: lastFit(need - 1n) }) ?? "", /time/);
    assert.equal(check({ expiredAt: lastFit(need) }), null);
    const local = { ...DEFAULT_ACCEPT_POLICY, minTimeToVote: 0n };
    assert.equal(check({ expiredAt: lastFit(1n) }, local), null);
  });

  it("needs an explicit minimum budget when stakes are in another token", () => {
    const usdc = { ...job, budget: 50_000_000n, bondFollowsBudget: false };
    assert.match(acceptProblem(usdc, DEFAULT_ACCEPT_POLICY, NOW) ?? "", /no minimum budget/);
    const policy = { ...DEFAULT_ACCEPT_POLICY, minBudget: 10_000_000n };
    assert.equal(acceptProblem(usdc, policy, NOW), null);
    assert.match(acceptProblem({ ...usdc, budget: 1n }, policy, NOW) ?? "", /budget/);
  });

  it("sizes the default bond limit in the stake token's own units", () => {
    // The default is 100 whole tokens. On a chain where bonds are in USDC (6 decimals) the old
    // limit of 100 * 10^18 base units was no limit at all.
    assert.equal(defaultMaxBond(18), 100n * ARL);
    assert.equal(defaultMaxBond(6), 100_000_000n);
    const usdcJob = { ...job, bond: 10_000_000_000n, budget: 10_000_000_000n };
    const policy = { ...DEFAULT_ACCEPT_POLICY, maxBond: defaultMaxBond(6) };
    assert.match(acceptProblem(usdcJob, policy, NOW) ?? "", /bond is larger/);
    assert.equal(acceptProblem({ ...usdcJob, bond: 20_000_000n }, policy, NOW), null);
    assert.throws(() => defaultMaxBond(-1));
    assert.throws(() => defaultMaxBond(37));
    assert.throws(() => defaultMaxBond(6.5));
  });

  it("keeps to the operator's client list when one is set", () => {
    const policy = { ...DEFAULT_ACCEPT_POLICY, clients: [CLIENT] };
    assert.equal(acceptProblem(job, policy, NOW), null);
    const other = { ...job, client: "0x2222222222222222222222222222222222222222" as const };
    assert.match(acceptProblem(other, policy, NOW) ?? "", /client/);
  });
});
