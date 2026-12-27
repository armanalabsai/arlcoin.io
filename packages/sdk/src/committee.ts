// A verified job's committee drawn from every staked validator (arl-committee-draw/2), instead of
// hand-picked. The client creates the job, then draws: the seed is the hash of the block a fixed
// number of blocks after the job's creation, and the validators' stake is read at that block. The
// provider repeats the draw with `checkCommitteeDraw` before approving the committee. Neither
// side picks the block, so neither can try blocks until the draw suits it.

import { isAddressEqual, parseAbi, type Address } from "viem";

import {
  BASE_MAINNET_TASK_DEPLOYMENTS,
  checkDraw,
  drawCommittee,
  type DrawCandidate,
  type DrawInputs,
} from "../../protocol/src/index.ts";
import { publicClientOf, type ReadClient } from "./client.ts";
import { getValidators } from "./validators.ts";

/** Blocks between the job's creation and the block whose hash seeds its draw (five seconds on Base). */
export const SEED_DELAY_BLOCKS = 25n;

export interface CommitteeDrawOptions {
  /** Seats; 3 to 7 on the verified evaluator. Default 3. */
  size?: number;
  /** The job's bond per member, in base units of the stake token: the free stake each needs. */
  bond: bigint;
  /** Client, provider and arbiter: never drawn. */
  exclude: readonly Address[];
  /**
   * The job the committee is for and the block that created it. The seed is the hash of the block
   * `SEED_DELAY_BLOCKS` after that one: fixed by the job, chosen by nobody.
   */
  job: { jobId: bigint; createdBlock: bigint };
  token?: "ARL" | "USDC";
  /**
   * Draw only among these validators, for example the ones running now (`getOnlineValidators`).
   * Both sides agree the list before the job is created: the provider repeats the draw with the
   * list it agreed to, never with one named after the seed block, when a list could be tried
   * until the draw suits its author.
   */
  only?: readonly Address[];
}

export interface CommitteeDraw {
  committee: Address[];
  /** What anyone needs to repeat the draw. */
  inputs: DrawInputs;
  candidates: DrawCandidate[];
}

const createdAbi = parseAbi([
  "event JobCreated(uint256 indexed jobId, address indexed client, address indexed provider, address evaluator, uint256 expiredAt, address hook)",
]);
const stakeAbi = parseAbi([
  "function stakeOf(address) view returns (uint256)",
  "function lockedOf(address) view returns (uint256)",
]);

export class CommitteeDrawError extends Error {
  override name = "CommitteeDrawError";
}

/** How long the client's draw waits for the seed block, in one-second steps. */
const SEED_WAIT_STEPS = 30;

async function inputsOf(c: ReadClient, o: CommitteeDrawOptions, wait: boolean) {
  const client = publicClientOf(c);
  const token = o.token ?? "ARL";
  const { evaluator, jobs, arbiter } = BASE_MAINNET_TASK_DEPLOYMENTS[token];
  // The seed block follows from the job (security report 2026-12-27). A block the client may pick
  // lets it try blocks until the draw names the validators it wants; so does a draw made before
  // the job exists. The escrow's own event proves the block the job was created in.
  const { jobId, createdBlock } = o.job;
  const created = await client.getContractEvents({
    address: jobs,
    abi: createdAbi,
    eventName: "JobCreated",
    args: { jobId },
    fromBlock: createdBlock,
    toBlock: createdBlock,
  });
  if (created.length === 0)
    throw new CommitteeDrawError(
      `job ${String(jobId)} was not created in block ${String(createdBlock)}`,
    );
  const seedBlock = createdBlock + SEED_DELAY_BLOCKS;
  const seed = () => client.getBlock({ blockNumber: seedBlock }).catch(() => undefined);
  let block = await seed();
  // A client that draws right after createJob is ahead of the seed block by five seconds.
  for (let i = 0; wait && !block?.hash && i < SEED_WAIT_STEPS; i++) {
    await new Promise((r) => setTimeout(r, 1_000));
    block = await seed();
  }
  if (!block?.hash)
    throw new CommitteeDrawError(`seed block ${String(seedBlock)} is not mined yet`);
  const { validators } = await getValidators(c);
  const only = o.only ? new Set(o.only.map((a) => a.toLowerCase())) : null;
  const candidates: DrawCandidate[] = [];
  for (const v of validators) {
    // Only stake on the evaluator the job will use counts: a validator's record on a retired
    // evaluator is another row.
    if (!isAddressEqual(v.evaluator, evaluator)) continue;
    if (only !== null && !only.has(v.validator.toLowerCase())) continue;
    // Stake and locked bonds as they stood at the seed block, so the draw depends on nothing that
    // happened after it: a validator that staked or unstaked later changes no committee.
    const read = (functionName: "stakeOf" | "lockedOf") =>
      client.readContract({
        address: evaluator,
        abi: stakeAbi,
        functionName,
        args: [v.validator],
        blockNumber: seedBlock,
      });
    const stake = await read("stakeOf");
    if (stake === 0n) continue;
    candidates.push({ validator: v.validator, freeStake: stake - (await read("lockedOf")) });
  }
  const inputs: DrawInputs = {
    chainId: 8453,
    evaluator,
    jobId,
    blockHash: block.hash,
    size: o.size ?? 3,
    minFreeStake: o.bond,
    exclude: [...o.exclude, arbiter],
  };
  return { inputs, candidates };
}

/**
 * Draws the job's committee from the validators staked on the evaluator at the seed block. Called
 * before that block is mined it waits for it, up to thirty seconds.
 */
export async function drawVerifiedCommittee(
  c: ReadClient,
  o: CommitteeDrawOptions,
): Promise<CommitteeDraw> {
  const { inputs, candidates } = await inputsOf(c, o, true);
  return { committee: drawCommittee(candidates, inputs), inputs, candidates };
}

/** Whether a proposed committee is the draw for this job (the provider's check). */
export async function checkCommitteeDraw(
  c: ReadClient,
  committee: readonly Address[],
  o: CommitteeDrawOptions,
): Promise<boolean> {
  const { inputs, candidates } = await inputsOf(c, o, false);
  return checkDraw(committee, candidates, inputs);
}
