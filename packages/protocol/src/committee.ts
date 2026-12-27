// arl-committee-draw/2: a committee drawn from every staked validator by a published rule, so a
// client cannot hand-pick friendly validators and a provider can check the draw before approving
// the committee. The rule is deterministic: anyone with the same inputs gets the same committee.
//
//   seed      = keccak256(abi.encode("arl-committee-draw/2", chainId, evaluator, jobId, blockHash))
//               blockHash: the hash of the block 25 blocks after the one that created the job.
//               The job fixes both, so neither side can try blocks, or anything it chooses
//               after that block (the spec hash is set at configure), until the draw suits it.
//   eligible  = validators with free stake (stake minus locked bonds) at that block of at least
//               the job's bond, not the client, the provider or the arbiter, each once, sorted by
//               address.
//   committee = the first `size` of a Fisher–Yates shuffle of `eligible`, where swap i draws
//               keccak256(abi.encode(seed, i)) mod (n - i).
//
// The evaluator contract is unchanged: the client configures the drawn committee as before and the
// provider approves it only when `checkDraw` agrees.

import { encodeAbiParameters, getAddress, keccak256, type Address, type Hex } from "viem";

export const COMMITTEE_DRAW_VERSION = "arl-committee-draw/2";

export class CommitteeDrawError extends Error {
  override name = "CommitteeDrawError";
}

export interface DrawCandidate {
  validator: Address;
  /** Free stake (stake minus locked bonds) in base units. */
  freeStake: bigint;
}

export interface DrawInputs {
  chainId: number;
  evaluator: Address;
  /** The job the committee is for; it exists before the seed block. */
  jobId: bigint;
  /** Hash of the block 25 blocks after the one that created the job. */
  blockHash: Hex;
  /** Seats to fill (3 to 7 on the verified evaluator). */
  size: number;
  /** Smallest free stake a member needs: the job's bond. */
  minFreeStake: bigint;
  /** Addresses that may not sit on the committee: client, provider, arbiter. */
  exclude: readonly Address[];
}

/** The seed of a draw. */
export function drawSeed(i: Pick<DrawInputs, "chainId" | "evaluator" | "jobId" | "blockHash">) {
  return keccak256(
    encodeAbiParameters(
      [
        { type: "string" },
        { type: "uint256" },
        { type: "address" },
        { type: "uint256" },
        { type: "bytes32" },
      ],
      [COMMITTEE_DRAW_VERSION, BigInt(i.chainId), i.evaluator, i.jobId, i.blockHash],
    ),
  );
}

/** The validators a draw may pick, in the canonical order the shuffle starts from. */
export function eligible(candidates: readonly DrawCandidate[], i: DrawInputs): Address[] {
  const excluded = new Set(i.exclude.map((a) => a.toLowerCase()));
  const seen = new Set<string>();
  const out: Address[] = [];
  for (const c of candidates) {
    const key = c.validator.toLowerCase();
    if (excluded.has(key) || seen.has(key) || c.freeStake < i.minFreeStake) continue;
    seen.add(key);
    out.push(getAddress(c.validator));
  }
  return out.sort((a, b) => (a.toLowerCase() < b.toLowerCase() ? -1 : 1));
}

/** Draws the committee. Throws when fewer eligible validators exist than seats. */
export function drawCommittee(candidates: readonly DrawCandidate[], i: DrawInputs): Address[] {
  if (!Number.isSafeInteger(i.size) || i.size < 1) {
    throw new CommitteeDrawError("size must be a positive integer");
  }
  const pool = eligible(candidates, i);
  if (pool.length < i.size) {
    throw new CommitteeDrawError(
      `only ${String(pool.length)} validators have enough free stake for ${String(i.size)} seats`,
    );
  }
  const seed = drawSeed(i);
  const n = pool.length;
  for (let k = 0; k < i.size; k++) {
    const r = BigInt(
      keccak256(encodeAbiParameters([{ type: "bytes32" }, { type: "uint256" }], [seed, BigInt(k)])),
    );
    const j = k + Number(r % BigInt(n - k));
    const a = pool[k] as Address;
    pool[k] = pool[j] as Address;
    pool[j] = a;
  }
  return pool.slice(0, i.size);
}

/** Whether `committee` is exactly the draw for these inputs (same members, same order). */
export function checkDraw(
  committee: readonly Address[],
  candidates: readonly DrawCandidate[],
  i: DrawInputs,
): boolean {
  let drawn: Address[];
  try {
    drawn = drawCommittee(candidates, i);
  } catch {
    return false;
  }
  return (
    drawn.length === committee.length &&
    drawn.every((a, k) => a.toLowerCase() === (committee[k] ?? "").toLowerCase())
  );
}
