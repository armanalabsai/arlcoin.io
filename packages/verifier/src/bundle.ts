// A portable evidence bundle for one verified job: everything a third party needs to check how an
// ERC-8183 job on ARLJobs was settled by ARLVerifiedEvaluator, in one JSON document. Each record
// carries the block and transaction it came from, so `verifyBundle` can re-read it from any RPC.
//
// What a valid bundle shows: the committed spec hash, the deliverable the provider submitted, every
// validator vote, that enough approvals named that same deliverable, and how the escrow settled.
// What it does not show: that a non-deterministic deliverable is semantically correct. Votes are
// re-execution results of a deterministic spec (docs/reexecution-spec.md), not a judgment of
// quality.

import { deploymentOf } from "@arl/protocol";
import { parseAbiItem, type Address, type Hex, type PublicClient } from "viem";

import { checkChain, evaluatorAbi, jobsAbi } from "./chain.ts";
import { LOG_WINDOW } from "./watch.ts";

export const BUNDLE_VERSION = "arl-evidence/1";

export interface EventRef {
  block: string;
  tx: Hex;
}

export interface EvidenceBundle {
  version: typeof BUNDLE_VERSION;
  chainId: number;
  jobs: Address;
  evaluator: Address;
  jobId: string;
  job: { client: Address; provider: Address; budget: string; status: number; description: string };
  config: { tier: number; threshold: number; specHash: Hex; committee: Address[] };
  submitted: (EventRef & { deliverable: Hex }) | null;
  votes: (EventRef & { validator: Address; approve: boolean; deliverable: Hex; evidence: Hex })[];
  decided: (EventRef & { approved: boolean }) | null;
  finalized: (EventRef & { approved: boolean; voteHash: Hex }) | null;
  settlement: (EventRef & { outcome: "completed" | "rejected" }) | null;
  /** The arbiter's ruling (Resolved), present only when the job was disputed and ruled. */
  resolved?: (EventRef & { approved: boolean; overturned: boolean }) | null;
}

const ev = {
  submitted: parseAbiItem(
    "event JobSubmitted(uint256 indexed jobId, address indexed provider, bytes32 deliverable)",
  ),
  completed: parseAbiItem(
    "event JobCompleted(uint256 indexed jobId, address indexed evaluator, bytes32 reason)",
  ),
  rejected: parseAbiItem(
    "event JobRejected(uint256 indexed jobId, address indexed rejector, bytes32 reason)",
  ),
  // A job settled at or after its deadline goes back to the client through claimRefund.
  expired: parseAbiItem("event JobExpired(uint256 indexed jobId)"),
  voted: parseAbiItem(
    "event Voted(uint256 indexed jobId, address indexed validator, bool approve, bytes32 deliverable, bytes32 evidence)",
  ),
  decided: parseAbiItem(
    "event Decided(uint256 indexed jobId, bool approved, uint64 challengeEnds)",
  ),
  finalized: parseAbiItem(
    "event Finalized(uint256 indexed jobId, bool approved, bytes32 voteHash)",
  ),
  resolved: parseAbiItem(
    "event Resolved(uint256 indexed jobId, bool approved, bool overturned, bytes32 reason)",
  ),
};

interface Log {
  blockNumber: bigint | null;
  transactionHash: Hex | null;
  args: Record<string, unknown>;
}

const ref = (l: Log): EventRef => ({
  block: (l.blockNumber ?? 0n).toString(),
  tx: l.transactionHash ?? "0x",
});

/** Reads the job's evidence from `fromBlock` (the evaluator's deployment block) to the head. */
export async function buildBundle(
  client: PublicClient,
  evaluator: Address,
  jobId: bigint,
  fromBlock: bigint,
  window: bigint = LOG_WINDOW,
): Promise<EvidenceBundle> {
  const chainId = await client.getChainId();
  checkChain(chainId);
  const jobs = await client.readContract({
    address: evaluator,
    abi: evaluatorAbi,
    functionName: "jobs",
  });
  const [job, config] = await Promise.all([
    client.readContract({ address: jobs, abi: jobsAbi, functionName: "getJob", args: [jobId] }),
    client.readContract({
      address: evaluator,
      abi: evaluatorAbi,
      functionName: "getConfig",
      args: [jobId],
    }),
  ]);
  const head = await client.getBlockNumber({ cacheTime: 0 });
  const logs = async (address: Address, event: (typeof ev)[keyof typeof ev]): Promise<Log[]> => {
    const out: Log[] = [];
    for (let from = fromBlock; from <= head; from += window) {
      const to = from + window - 1n < head ? from + window - 1n : head;
      const batch = await client.getLogs({
        address,
        event,
        args: { jobId },
        fromBlock: from,
        toBlock: to,
      });
      out.push(...(batch as unknown as Log[]));
    }
    return out;
  };
  const [sub, comp, rej, exp, votes, dec, fin, res] = await Promise.all([
    logs(jobs, ev.submitted),
    logs(jobs, ev.completed),
    logs(jobs, ev.rejected),
    logs(jobs, ev.expired),
    logs(evaluator, ev.voted),
    logs(evaluator, ev.decided),
    logs(evaluator, ev.finalized),
    logs(evaluator, ev.resolved),
  ]);
  const lastRes = res.at(-1);
  const lastSub = sub.at(-1);
  const lastDec = dec.at(-1);
  const lastFin = fin.at(-1);
  const settle = comp.at(-1) ?? rej.at(-1) ?? exp.at(-1);
  return {
    version: BUNDLE_VERSION,
    chainId,
    jobs,
    evaluator,
    jobId: jobId.toString(),
    job: {
      client: job.client,
      provider: job.provider,
      budget: job.budget.toString(),
      status: job.status,
      description: job.description,
    },
    config: {
      tier: config.tier,
      threshold: config.threshold,
      specHash: config.specHash,
      committee: [...config.committee],
    },
    submitted: lastSub ? { ...ref(lastSub), deliverable: lastSub.args.deliverable as Hex } : null,
    votes: votes.map((v) => ({
      ...ref(v),
      validator: v.args.validator as Address,
      approve: v.args.approve as boolean,
      deliverable: v.args.deliverable as Hex,
      evidence: v.args.evidence as Hex,
    })),
    decided: lastDec ? { ...ref(lastDec), approved: lastDec.args.approved as boolean } : null,
    finalized: lastFin
      ? {
          ...ref(lastFin),
          approved: lastFin.args.approved as boolean,
          voteHash: lastFin.args.voteHash as Hex,
        }
      : null,
    settlement: settle
      ? { ...ref(settle), outcome: settle === comp.at(-1) ? "completed" : "rejected" }
      : null,
    // Only when there was a ruling, so bundles of undisputed jobs keep their earlier shape.
    ...(lastRes
      ? {
          resolved: {
            ...ref(lastRes),
            approved: lastRes.args.approved as boolean,
            overturned: lastRes.args.overturned as boolean,
          },
        }
      : {}),
  };
}

/** Internal consistency, no network: returns the problems found (empty when the bundle holds). */
export function checkBundle(b: EvidenceBundle): string[] {
  const p: string[] = [];
  if ((b.version as string) !== BUNDLE_VERSION) p.push(`unknown version ${b.version}`);
  // On Base Mainnet, where every escrow and evaluator ARL deployed is listed, a bundle from
  // another evaluator is refused: a contract anyone deployed can emit the same events and read
  // back as consistent (security reports 2026-12-28, 2026-12-29). Other chains are not refused
  // here: test and local chains have no list.
  if (b.chainId === 8453 && deploymentOf(b.chainId, b.jobs, b.evaluator) === "unknown") {
    p.push(`evaluator ${b.evaluator} with escrow ${b.jobs} is not an ARL deployment on Base`);
  }
  const committee = new Set(b.config.committee.map((a) => a.toLowerCase()));
  const seen = new Set<string>();
  for (const v of b.votes) {
    const who = v.validator.toLowerCase();
    if (!committee.has(who)) p.push(`vote by ${v.validator}, who is not in the committee`);
    if (seen.has(who)) p.push(`${v.validator} voted twice`);
    seen.add(who);
  }
  const approvals = b.votes.filter((v) => v.approve);
  if (b.decided?.approved) {
    if (!b.submitted) p.push("approved without a submitted deliverable");
    if (approvals.length < b.config.threshold)
      p.push(`approved with ${approvals.length} approvals, threshold ${b.config.threshold}`);
    for (const v of approvals)
      if (b.submitted && v.deliverable.toLowerCase() !== b.submitted.deliverable.toLowerCase())
        p.push(`${v.validator} approved a different deliverable`);
  }
  // A rejection happens only once no deliverable can reach the threshold. A finalization that
  // differs from the decision is an arbiter's ruling on a dispute, which checkEvidence accepts too.
  // Counted per deliverable, as the evaluator counts (security report 2026-12-14, L-05):
  // approvals split over hashes can leave every hash short of the threshold.
  const open = b.config.committee.length - b.votes.length;
  const perHash = new Map<string, number>();
  for (const v of approvals) {
    const h = v.deliverable.toLowerCase();
    perHash.set(h, (perHash.get(h) ?? 0) + 1);
  }
  const top = Math.max(0, ...perHash.values());
  if (b.decided?.approved === false && top + open >= b.config.threshold)
    p.push("rejected while the threshold was still reachable");
  // A provider is paid only through the evaluator's settlement, which follows a decision and
  // emits Finalized (the same rule as checkEvidence in @arl/protocol).
  if (b.settlement?.outcome === "completed" && (!b.decided || !b.finalized))
    p.push("a completed settlement needs a decision and a finalization");
  // Paying the provider against a rejected decision needs the arbiter's overturning ruling.
  if (
    b.decided?.approved === false &&
    b.settlement?.outcome === "completed" &&
    !(b.resolved?.overturned && b.resolved.approved)
  )
    p.push("a rejected decision was settled as completed without a ruling");
  if (new Set(b.config.committee.map((a) => a.toLowerCase())).size !== b.config.committee.length)
    p.push("the committee lists an address twice");
  if (b.finalized && b.settlement) {
    const expected = b.finalized.approved ? "completed" : "rejected";
    if (b.settlement.outcome !== expected)
      p.push(`escrow ${b.settlement.outcome}, expected ${expected}`);
  }
  return p;
}

/** Re-reads the job from the chain and lists every field that differs from the bundle. */
export async function verifyBundle(
  client: PublicClient,
  b: EvidenceBundle,
  fromBlock: bigint,
  window: bigint = LOG_WINDOW,
): Promise<string[]> {
  const problems = checkBundle(b);
  const fresh = await buildBundle(client, b.evaluator, BigInt(b.jobId), fromBlock, window);
  // Hex strings (addresses, hashes) compare case-insensitively; every other string, such as the
  // job description (the spec URI, where case matters), must match exactly.
  const norm = (x: unknown) =>
    JSON.stringify(x, (_k, v: unknown) =>
      typeof v === "string" && /^0x[0-9a-fA-F]*$/.test(v) ? v.toLowerCase() : v,
    );
  // `resolved` is optional: a missing one and a null one both mean no ruling, and a ruling the
  // chain does not have is reported like any other mismatch.
  const keys = new Set<keyof EvidenceBundle>([
    ...(Object.keys(fresh) as (keyof EvidenceBundle)[]),
    "resolved",
  ]);
  for (const k of keys) {
    if (norm(fresh[k] ?? null) !== norm(b[k] ?? null))
      problems.push(`${k} does not match the chain`);
  }
  return problems;
}
