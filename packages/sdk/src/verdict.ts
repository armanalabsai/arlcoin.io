// Verification without escrow for platforms that keep their own payments (arl-attestation/1). A
// platform collects the verdicts ARL validators signed for one request and calls `checkVerdict`:
// it counts only signatures about this request, spec and deliverable, on the ARL verified
// evaluator, from signers whose free stake there is at least `minStake` at the latest block.

import { createPublicClient, http, parseAbi, type Address, type Hex } from "viem";
import { base } from "viem/chains";

import {
  BASE_MAINNET_TASK_DEPLOYMENTS,
  decideVerdict,
  type VerdictDecision,
} from "../../protocol/src/index.ts";
import { publicClientOf, type ReadClient } from "./client.ts";

const stakeAbi = parseAbi([
  "function stakeOf(address) view returns (uint256)",
  "function lockedOf(address) view returns (uint256)",
]);

export interface CheckVerdictOptions {
  /** Fresh and random for every payment: signatures stay valid, so a reused id can be replayed. */
  requestId: Hex;
  specHash: Hex;
  deliverable: Hex;
  /** Distinct staked validators that must agree; default 2. */
  threshold?: number;
  /** Smallest free stake in base units; default 100 ARL. */
  minStake?: bigint;
  /** Ignore signatures issued before this time (unix seconds): when you opened the request. */
  notBefore?: bigint;
  /** Which ARL evaluator the signatures name; default the ARL escrow's. */
  token?: "ARL" | "USDC";
  /** A client; default a public Base Mainnet endpoint. */
  client?: ReadClient;
  /**
   * Count only validators who also signed with their arl-pq/1 (ML-DSA-87) key, so the decision
   * stays sound once elliptic-curve signatures can be forged. Default false.
   */
  requirePostQuantum?: boolean;
}

export async function checkVerdict(
  signatures: unknown[],
  o: CheckVerdictOptions,
): Promise<VerdictDecision & { evaluator: Address; block: bigint }> {
  const client = o.client
    ? publicClientOf(o.client)
    : createPublicClient({ chain: base, transport: http("https://mainnet.base.org") });
  const evaluator = BASE_MAINNET_TASK_DEPLOYMENTS[o.token ?? "ARL"].evaluator;
  const block = await client.getBlockNumber();
  const decision = await decideVerdict(
    signatures,
    {
      chainId: 8453,
      evaluator,
      requestId: o.requestId,
      specHash: o.specHash,
      deliverable: o.deliverable,
      threshold: o.threshold ?? 2,
      minStake: o.minStake ?? 100n * 10n ** 18n,
      ...(o.notBefore !== undefined ? { notBefore: o.notBefore } : {}),
      ...(o.requirePostQuantum === true ? { requirePostQuantum: true } : {}),
    },
    async (ev, validator) => {
      const [staked, locked] = await Promise.all([
        client.readContract({
          address: ev,
          abi: stakeAbi,
          functionName: "stakeOf",
          args: [validator],
          blockNumber: block,
        }),
        client.readContract({
          address: ev,
          abi: stakeAbi,
          functionName: "lockedOf",
          args: [validator],
          blockNumber: block,
        }),
      ]);
      return staked - locked;
    },
  );
  return { ...decision, evaluator, block };
}
