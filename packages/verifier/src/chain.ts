// The on-chain side of a validator: read a job and its committed spec hash, find the submitted
// deliverable, accept, vote. Base Mainnet (where the evaluator is deployed, see
// docs/mainnet-services.md), Celo, BNB Smart Chain, Arbitrum One, OP Mainnet and Polygon PoS (the
// same escrow and evaluator paid in USDC, docs/celo-bnb.md), Base Sepolia and the local chain;
// any other chain is refused.

import process from "node:process";

import {
  fallback,
  http,
  parseAbi,
  parseAbiItem,
  type Account,
  type Address,
  type Chain,
  type Hex,
  type PublicClient,
  type Transport,
  type WalletClient,
} from "viem";

export const ALLOWED_CHAINS = [8_453, 42_220, 56, 42_161, 10, 137, 1, 84_532, 31_337] as const;

// ERC-8021 attribution: ARL's Base Builder Code (the same one the app uses), appended to the
// calldata of the transactions this tool sends on Base Mainnet so that Base counts them as ARL
// activity. Contracts ignore the trailing bytes. ARL_BUILDER_ATTRIBUTION=off leaves it out.
export const BUILDER_SUFFIX: Hex = "0x62635f3368376c753568300b0080218021802180218021802180218021";

/**
 * The transport for an RPC setting. A comma-separated list ("https://a,https://b") becomes a
 * fallback transport that moves to the next endpoint when one fails or rate-limits, so a single
 * public RPC going down does not stop a validator.
 */
export function rpcTransport(rpc: string): Transport {
  const urls = rpc
    .split(",")
    .map((u) => u.trim())
    .filter((u) => u !== "");
  if (urls.length <= 1) return http(urls[0] ?? rpc);
  return fallback(
    urls.map((u) => http(u)),
    { rank: false, retryCount: 2 },
  );
}

export const builderSuffix = (chainId: number): Hex | undefined =>
  chainId === 8_453 && process.env.ARL_BUILDER_ATTRIBUTION !== "off" ? BUILDER_SUFFIX : undefined;

export class ChainError extends Error {
  override name = "ChainError";
}

export function checkChain(chainId: number): void {
  if (!(ALLOWED_CHAINS as readonly number[]).includes(chainId)) {
    throw new ChainError(
      `chain ${chainId} is not allowed (Base Mainnet, Celo, BNB Smart Chain, Arbitrum One, OP Mainnet, Polygon, Ethereum, Base Sepolia and local only)`,
    );
  }
}

export const jobsAbi = parseAbi([
  "struct Job { uint256 id; address client; address provider; address evaluator; string description; uint256 budget; uint256 expiredAt; uint8 status; address hook; }",
  "function getJob(uint256 jobId) view returns (Job)",
  "event JobSubmitted(uint256 indexed jobId, address indexed provider, bytes32 deliverable)",
]);

export const evaluatorAbi = parseAbi([
  "struct Config { uint8 tier; uint8 threshold; uint64 voteWindow; uint64 challengeWindow; uint96 bond; uint256 providerAgentId; bytes32 specHash; address[] committee; }",
  "struct Verdict { uint8 phase; bool providerApproved; uint8 approvals; uint8 rejections; uint8 topApprovals; uint64 voteEnds; uint64 challengeEnds; address challenger; uint256 bond; bytes32 deliverable; bytes32 voteHash; }",
  "function jobs() view returns (address)",
  "function bondFollowsBudget() view returns (bool)",
  "function getConfig(uint256 jobId) view returns (Config)",
  "function getVerdict(uint256 jobId) view returns (Verdict)",
  "function voteOf(uint256 jobId, address validator) view returns (uint8)",
  "function accept(uint256 jobId)",
  "function vote(uint256 jobId, bool approve, bytes32 deliverable, bytes32 evidence)",
  "function finalize(uint256 jobId)",
  "function expireDispute(uint256 jobId)",
  "function closeUndecided(uint256 jobId)",
  "function arbiterDeadline(uint256 jobId) view returns (uint256)",
]);

/** ARLVerifiedEvaluator.Phase values the keeper acts on. */
export const Phase = { Configured: 1, Approved: 2, Rejected: 3, Disputed: 4 } as const;

/**
 * The settlement call a decided job is due for, or null: `finalize` once the challenge window
 * has passed on an approved or rejected job, `expireDispute` once the arbiter's deadline has
 * passed on a disputed one, `closeUndecided` once the vote window has ended without a decision.
 * Anyone may make these calls; a validator makes them so a provider whose work was approved does
 * not have to watch the deadline itself (security report 2026-11-15), and so a job whose vote
 * failed is closed instead of being re-executed on every pass (security report 2026-11-16). An
 * evaluator without `arbiterDeadline` (v4) never reports `expireDispute`.
 */
/** The permissionless calls that move a stalled or decided job on. */
export type SettlementCall = "finalize" | "expireDispute" | "closeUndecided";

export async function settlementDue(
  client: PublicClient,
  evaluator: Address,
  jobId: bigint,
): Promise<SettlementCall | null> {
  const v = await client.readContract({
    address: evaluator,
    abi: evaluatorAbi,
    functionName: "getVerdict",
    args: [jobId],
  });
  const { timestamp } = await client.getBlock();
  if (v.phase === Phase.Configured) {
    return v.voteEnds !== 0n && timestamp >= v.voteEnds ? "closeUndecided" : null;
  }
  if (v.phase === Phase.Approved || v.phase === Phase.Rejected) {
    return timestamp >= v.challengeEnds ? "finalize" : null;
  }
  if (v.phase === Phase.Disputed) {
    const deadline = await client
      .readContract({
        address: evaluator,
        abi: evaluatorAbi,
        functionName: "arbiterDeadline",
        args: [jobId],
      })
      .catch(() => null);
    return deadline !== null && timestamp >= deadline ? "expireDispute" : null;
  }
  return null;
}

/** ARLJobs.JobStatus. */
export const JobStatus = {
  Open: 0,
  Funded: 1,
  Submitted: 2,
  Completed: 3,
  Rejected: 4,
  Expired: 5,
} as const;
/** ARLVerifiedEvaluator member states (`voteOf`). */
export const MemberState = {
  None: 0,
  Member: 1,
  Accepted: 2,
  Approved: 3,
  Rejected: 4,
  Absent: 5,
} as const;

export interface JobView {
  jobs: Address;
  status: number;
  /** The job description: by convention the spec's URI (https or ipfs). */
  description: string;
  specHash: Hex;
  phase: number;
  memberState: number;
  /** When the vote window ends (seconds), 0 before voting has started. */
  voteEnds: bigint;
  /** The deliverable from `JobSubmitted`, if the job was submitted. */
  deliverable: Hex | null;
  /**
   * The transaction that made the latest submission. A task that is not re-executed carries its
   * proof URI in that call's third argument (research.ts, proofUriOf).
   */
  submissionTx: Hex | null;
  /** Who pays for the job. */
  client: Address;
  /** The escrowed amount, in the escrow token's smallest unit (0 until the budget is set). */
  budget: bigint;
  /** The job's deadline (seconds): an accepted bond can stay locked until then. */
  expiredAt: bigint;
  /** Length of the vote window (seconds). */
  voteWindow: bigint;
  /** Length of one challenge window (seconds). */
  challengeWindow: bigint;
  /**
   * The bond a member locks by accepting, in the stake token's smallest unit: the job's floor, or
   * a tenth of the budget when that is larger and stakes are in the escrow's token.
   */
  bond: bigint;
  /** True when stakes are in the escrow's payment token, so bond and budget compare. */
  bondFollowsBudget: boolean;
}

/** Blocks per eth_getLogs call when reading a job; public RPCs cap the range of one call. */
const READ_WINDOW = 5_000n;
/** How far back a job's submission is looked for: longer than any job lives (365 days on Base). */
const SUBMISSION_LOOKBACK = 16_000_000n;

export async function readJob(
  client: PublicClient,
  evaluator: Address,
  jobId: bigint,
  validator: Address,
  window: bigint = READ_WINDOW,
): Promise<JobView> {
  checkChain(await client.getChainId());
  const jobs = await client.readContract({
    address: evaluator,
    abi: evaluatorAbi,
    functionName: "jobs",
  });
  const [job, config, verdict, memberState, bondFollowsBudget] = await Promise.all([
    client.readContract({ address: jobs, abi: jobsAbi, functionName: "getJob", args: [jobId] }),
    client.readContract({
      address: evaluator,
      abi: evaluatorAbi,
      functionName: "getConfig",
      args: [jobId],
    }),
    client.readContract({
      address: evaluator,
      abi: evaluatorAbi,
      functionName: "getVerdict",
      args: [jobId],
    }),
    client.readContract({
      address: evaluator,
      abi: evaluatorAbi,
      functionName: "voteOf",
      args: [jobId, validator],
    }),
    client.readContract({
      address: evaluator,
      abi: evaluatorAbi,
      functionName: "bondFollowsBudget",
    }),
  ]);
  let deliverable: Hex | null = null;
  let submissionTx: Hex | null = null;
  if (job.status >= JobStatus.Submitted) {
    // The latest submission, searched from the head backwards one bounded range at a time, so
    // an RPC that caps the range of eth_getLogs (as public endpoints do) still answers.
    const submitted = parseAbiItem(
      "event JobSubmitted(uint256 indexed jobId, address indexed provider, bytes32 deliverable)",
    );
    const head = await client.getBlockNumber({ cacheTime: 0 });
    const floor = head > SUBMISSION_LOOKBACK ? head - SUBMISSION_LOOKBACK : 0n;
    for (let to = head; deliverable === null && to >= floor; to -= window) {
      const from = to - window + 1n > floor ? to - window + 1n : floor;
      const logs = await client.getLogs({
        address: jobs,
        event: submitted,
        args: { jobId },
        fromBlock: from,
        toBlock: to,
      });
      const last = logs.at(-1);
      deliverable = last?.args.deliverable ?? null;
      submissionTx = last?.transactionHash ?? null;
      if (from === floor) break;
    }
  }
  return {
    jobs,
    status: job.status,
    description: job.description,
    specHash: config.specHash,
    phase: verdict.phase,
    memberState,
    voteEnds: verdict.voteEnds,
    deliverable,
    submissionTx,
    client: job.client,
    budget: job.budget,
    expiredAt: job.expiredAt,
    voteWindow: config.voteWindow,
    challengeWindow: config.challengeWindow,
    bond:
      verdict.bond !== 0n
        ? verdict.bond
        : bondFollowsBudget && job.budget / 10n > config.bond
          ? job.budget / 10n
          : config.bond,
    bondFollowsBudget,
  };
}

export type Wallet = WalletClient<Transport, Chain, Account>;

export async function acceptJob(
  wallet: Wallet,
  client: PublicClient,
  evaluator: Address,
  jobId: bigint,
): Promise<Hex> {
  checkChain(await client.getChainId());
  const hash = await wallet.writeContract({
    address: evaluator,
    abi: evaluatorAbi,
    functionName: "accept",
    args: [jobId],
  });
  const receipt = await client.waitForTransactionReceipt({ hash });
  if (receipt.status !== "success") throw new Error(`transaction ${hash} reverted`);
  return hash;
}

export async function castVote(
  wallet: Wallet,
  client: PublicClient,
  evaluator: Address,
  jobId: bigint,
  approve: boolean,
  deliverable: Hex,
  evidence: Hex,
): Promise<Hex> {
  checkChain(await client.getChainId());
  const hash = await wallet.writeContract({
    address: evaluator,
    abi: evaluatorAbi,
    functionName: "vote",
    args: [jobId, approve, deliverable, evidence],
  });
  const receipt = await client.waitForTransactionReceipt({ hash });
  if (receipt.status !== "success") throw new Error(`transaction ${hash} reverted`);
  return hash;
}

/** Sends the settlement call `settlementDue` reported. */
export async function settle(
  wallet: Wallet,
  client: PublicClient,
  evaluator: Address,
  jobId: bigint,
  call: SettlementCall,
): Promise<Hex> {
  checkChain(await client.getChainId());
  const hash = await wallet.writeContract({
    address: evaluator,
    abi: evaluatorAbi,
    functionName: call,
    args: [jobId],
  });
  const receipt = await client.waitForTransactionReceipt({ hash });
  if (receipt.status !== "success") throw new Error(`transaction ${hash} reverted`);
  return hash;
}

const stakeAbi = parseAbi([
  "function stakeToken() view returns (address)",
  "function decimals() view returns (uint8)",
]);

/** The decimals of the token this evaluator takes stakes and bonds in. */
export async function stakeTokenDecimals(
  client: Pick<PublicClient, "readContract">,
  evaluator: Address,
): Promise<number> {
  const token = await client.readContract({
    address: evaluator,
    abi: stakeAbi,
    functionName: "stakeToken",
  });
  return client.readContract({ address: token, abi: stakeAbi, functionName: "decimals" });
}
