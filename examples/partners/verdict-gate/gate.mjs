// Release an outside escrow on ARL's verdict.
//
//   node gate.mjs <base rpc url> <ARL|USDC> <job id> [expected deliverable 0x…]
//
// An escrow or marketplace that keeps its own contract can still ask one question before it pays:
// did ARL's staked validators approve this work, and is that decision final? This reads the two
// facts from Base with plain eth_call (no dependencies, no ARL API) and prints a decision:
//
//   release  the validators approved, the challenge window passed and ARL paid the provider
//   refund   the work was rejected, the job expired or the decision failed
//   wait     not decided yet (voting, challenge window open, or disputed)
//   hold     decided, but for a different deliverable than the one you expected
//
// Exit code: 0 release, 1 refund, 2 wait, 3 hold, 4 error.

import { pathToFileURL } from "node:url";

/** ARL's live contracts on Base Mainnet (chain id 8453). */
export const DEPLOYMENTS = {
  ARL: {
    escrow: "0xa45f9eCC89444CbDdF84A17c0ff520C56Bea735f",
    evaluator: "0x752B276908cBAd2646144d5363Af89690682Fc29",
  },
  USDC: {
    escrow: "0xcF00D2Df276D179234A75582eCaa9185342A61B8",
    evaluator: "0x5341Eb853d864B4E9968C855CCcB778a7B1EB0B3",
  },
};

const GET_VERDICT = "0x33f3e74b"; // getVerdict(uint256)
const GET_JOB = "0xbf22c457"; // getJob(uint256)

export const PHASES = [
  "None",
  "Configured",
  "Approved",
  "Rejected",
  "Disputed",
  "Finalized",
  "Released",
  "Failed",
];
export const STATUSES = ["Open", "Funded", "Submitted", "Completed", "Rejected", "Expired"];

const word = (hex, i) => hex.slice(2 + 64 * i, 2 + 64 * (i + 1));
const uint = (hex, i) => BigInt(`0x${word(hex, i)}`);
const address = (hex, i) => `0x${word(hex, i).slice(24)}`;

/** ARLVerifiedEvaluator.Verdict: eleven static words. */
export function decodeVerdict(hex) {
  if (hex.length < 2 + 64 * 11) throw new Error("getVerdict returned too little data");
  const phase = Number(uint(hex, 0));
  return {
    phase: PHASES[phase] ?? `Phase ${phase}`,
    providerApproved: uint(hex, 1) === 1n,
    approvals: Number(uint(hex, 2)),
    rejections: Number(uint(hex, 3)),
    voteEnds: Number(uint(hex, 5)),
    challengeEnds: Number(uint(hex, 6)),
    challenger: address(hex, 7),
    deliverable: `0x${word(hex, 9)}`,
    voteHash: `0x${word(hex, 10)}`,
  };
}

/** ARLJobs.Job: a struct with one string, so word 0 is its offset and the head follows. */
export function decodeJob(hex) {
  if (hex.length < 2 + 64 * 10) throw new Error("getJob returned too little data");
  const status = Number(uint(hex, 8));
  return {
    client: address(hex, 2),
    provider: address(hex, 3),
    evaluator: address(hex, 4),
    budget: uint(hex, 6).toString(),
    expiredAt: Number(uint(hex, 7)),
    status: STATUSES[status] ?? `Status ${status}`,
  };
}

/** The decision, from the escrow's job and the evaluator's verdict. */
export function decide(job, verdict, expectedDeliverable) {
  if (/^0x0{40}$/.test(job.client)) return { decision: "wait", reason: "no such job" };
  if (job.status === "Completed" && verdict.phase === "Finalized") {
    if (
      expectedDeliverable !== undefined &&
      verdict.deliverable.toLowerCase() !== expectedDeliverable.toLowerCase()
    ) {
      return { decision: "hold", reason: "approved, but for a different deliverable" };
    }
    return {
      decision: "release",
      reason: `approved by ${verdict.approvals} validators, final, provider paid`,
    };
  }
  if (job.status === "Rejected" || job.status === "Expired") {
    return { decision: "refund", reason: `escrow job is ${job.status}` };
  }
  if (verdict.phase === "Failed") return { decision: "refund", reason: "the decision failed" };
  if (verdict.phase === "Finalized" || verdict.phase === "Released") {
    // Final without a payment to the provider: rejected, or settled after the deadline.
    return { decision: "refund", reason: `final (${verdict.phase}) without paying the provider` };
  }
  if (verdict.phase === "Disputed")
    return { decision: "wait", reason: "disputed, arbiter to rule" };
  if (verdict.phase === "Approved" || verdict.phase === "Rejected") {
    return {
      decision: "wait",
      reason: `${verdict.phase.toLowerCase()} by vote, challenge window open until ${verdict.challengeEnds}`,
    };
  }
  return { decision: "wait", reason: `not decided yet (${verdict.phase}, job ${job.status})` };
}

async function ethCall(rpc, to, data) {
  const res = await fetch(rpc, {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: JSON.stringify({
      jsonrpc: "2.0",
      id: 1,
      method: "eth_call",
      params: [{ to, data }, "latest"],
    }),
  });
  const body = await res.json();
  if (body.error) throw new Error(body.error.message);
  return body.result;
}

/** Reads both contracts and decides. */
export async function gate(rpc, token, jobId, expectedDeliverable) {
  const d = DEPLOYMENTS[token];
  if (!d) throw new Error("token must be ARL or USDC");
  const arg = BigInt(jobId).toString(16).padStart(64, "0");
  const [jobHex, verdictHex] = await Promise.all([
    ethCall(rpc, d.escrow, GET_JOB + arg),
    ethCall(rpc, d.evaluator, GET_VERDICT + arg),
  ]);
  const job = decodeJob(jobHex);
  const verdict = decodeVerdict(verdictHex);
  return {
    ...decide(job, verdict, expectedDeliverable),
    token,
    jobId: String(jobId),
    job,
    verdict,
  };
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  const [rpc, token, jobId, expected] = process.argv.slice(2);
  if (!rpc || !token || !jobId) {
    console.error("usage: node gate.mjs <base rpc url> <ARL|USDC> <job id> [expected deliverable]");
    process.exit(4);
  }
  try {
    const out = await gate(rpc, token, jobId, expected);
    console.log(JSON.stringify(out, null, 2));
    process.exit({ release: 0, refund: 1, wait: 2, hold: 3 }[out.decision]);
  } catch (e) {
    console.error(e instanceof Error ? e.message : String(e));
    process.exit(4);
  }
}
