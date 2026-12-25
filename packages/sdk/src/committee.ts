// A verified job's committee drawn from every staked validator (arl-committee-draw/1), instead of
// hand-picked. The client draws it before `openVerifiedJob`; the provider checks it with
// `checkCommitteeDraw` before approving the committee. Both read the same validators at a block
// they can name, so they agree.

import { isAddressEqual, type Address, type Hex } from "viem";

import {
  BASE_MAINNET_TASK_DEPLOYMENTS,
  checkDraw,
  drawCommittee,
  type DrawCandidate,
  type DrawInputs,
} from "../../protocol/src/index.ts";
import { publicClientOf, type ReadClient } from "./client.ts";
import { getValidators } from "./validators.ts";

export interface CommitteeDrawOptions {
  specHash: Hex;
  /** Seats; 3 to 7 on the verified evaluator. Default 3. */
  size?: number;
  /** The job's bond per member, in base units of the stake token: the free stake each needs. */
  bond: bigint;
  /** Client, provider and arbiter: never drawn. */
  exclude: readonly Address[];
  /** A block mined after the job was created; its hash seeds the draw. Default: the latest. */
  blockNumber?: bigint;
  token?: "ARL" | "USDC";
  /**
   * Draw only among these validators, for example the ones running now (`getOnlineValidators`).
   * The provider repeats the draw with the same list, so publish it with the job.
   */
  only?: readonly Address[];
}

export interface CommitteeDraw {
  committee: Address[];
  /** What anyone needs to repeat the draw. */
  inputs: DrawInputs;
  candidates: DrawCandidate[];
}

async function inputsOf(c: ReadClient, o: CommitteeDrawOptions) {
  const client = publicClientOf(c);
  const token = o.token ?? "ARL";
  const evaluator = BASE_MAINNET_TASK_DEPLOYMENTS[token].evaluator;
  const block = await client.getBlock(
    o.blockNumber === undefined ? {} : { blockNumber: o.blockNumber },
  );
  const { validators } = await getValidators(c);
  const only = o.only ? new Set(o.only.map((a) => a.toLowerCase())) : null;
  const candidates: DrawCandidate[] = validators
    // Only stake on the evaluator the job will use counts: a validator's record on a retired
    // evaluator is another row.
    .filter((v) => isAddressEqual(v.evaluator, evaluator) && v.stake !== undefined)
    .filter((v) => only === null || only.has(v.validator.toLowerCase()))
    .map((v) => ({
      validator: v.validator,
      freeStake: BigInt(v.stake ?? "0") - BigInt(v.locked ?? "0"),
    }));
  const inputs: DrawInputs = {
    chainId: 8453,
    evaluator,
    specHash: o.specHash,
    blockHash: block.hash,
    size: o.size ?? 3,
    minFreeStake: o.bond,
    exclude: [...o.exclude, BASE_MAINNET_TASK_DEPLOYMENTS[token].arbiter],
  };
  return { inputs, candidates };
}

/** Draws a committee from the validators staked on the evaluator now. */
export async function drawVerifiedCommittee(
  c: ReadClient,
  o: CommitteeDrawOptions,
): Promise<CommitteeDraw> {
  const { inputs, candidates } = await inputsOf(c, o);
  return { committee: drawCommittee(candidates, inputs), inputs, candidates };
}

/** Whether a proposed committee is the draw for the named block (the provider's check). */
export async function checkCommitteeDraw(
  c: ReadClient,
  committee: readonly Address[],
  o: CommitteeDrawOptions & { blockNumber: bigint },
): Promise<boolean> {
  const { inputs, candidates } = await inputsOf(c, o);
  return checkDraw(committee, candidates, inputs);
}
