// The work certificate (ARLWorkCertificate, docs/mainnet-services.md "Work certificate"): a
// soulbound token for a job that ARL's verified evaluator approved and the escrow paid out. It
// lists the ARL escrow at index 0 and the USDC escrow at index 1, each with its verified
// evaluator. Anyone may mint it; it always goes to the job's provider. Base Mainnet only.

import { isAddressEqual, parseAbi } from "viem";
import type { Address } from "viem";

import type { Job, JobTokenSymbol } from "./jobs.ts";

export const WORK_CERTIFICATE: Address = "0x96A06c45A2c1F653CE7038c76438281ADCB7dc74";

export const workCertificateAbi = parseAbi([
  "function mint(uint256 escrow, uint256 jobId) returns (uint256)",
  "function ownerOf(uint256 tokenId) view returns (address)",
]);

/** The certificate's index of each escrow and the verified evaluator it requires. */
export const CERTIFIED_ESCROWS: Record<JobTokenSymbol, { index: bigint; evaluator: Address }> = {
  ARL: { index: 0n, evaluator: "0x752B276908cBAd2646144d5363Af89690682Fc29" },
  USDC: { index: 1n, evaluator: "0x5341Eb853d864B4E9968C855CCcB778a7B1EB0B3" },
};

/** The token id of a job's certificate: the escrow index above the job id (tokenIdOf). */
export function certificateTokenId(escrowIndex: bigint, jobId: bigint): bigint {
  return (escrowIndex << 128n) | (jobId & ((1n << 128n) - 1n));
}

/**
 * The escrow index under which a job can be certified, or null: only a completed job that the
 * escrow's verified evaluator decided earns one.
 */
export function certifiableIndex(job: Pick<Job, "status" | "evaluator" | "token">): bigint | null {
  const listed = CERTIFIED_ESCROWS[job.token ?? "ARL"];
  if (job.status !== "Completed" || !isAddressEqual(job.evaluator, listed.evaluator)) return null;
  return listed.index;
}

/** The certificate's page on BaseScan. */
export function certificateUrl(tokenId: bigint): string {
  return `https://basescan.org/nft/${WORK_CERTIFICATE}/${tokenId.toString()}`;
}
