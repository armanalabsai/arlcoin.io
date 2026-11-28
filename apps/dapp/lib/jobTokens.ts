// The escrows a job can be paid through on the chain this build targets. ARL is always there; on
// Base Mainnet a job can also be paid in USDC through the USDC escrow (same ARLJobs code, nonce 67
// in docs/mainnet-services.md). The client picks; ARL is never required to post a job.

import type { Address } from "viem";

import { ARL, IS_MAINNET, deployBlock } from "./contracts.ts";
import type { JobTokenSymbol } from "./jobs.ts";

export interface JobToken {
  symbol: JobTokenSymbol;
  /** The ARLJobs escrow paid in this token. */
  escrow: Address;
  /** The ERC-20 the budget is paid in. */
  token: Address;
  decimals: number;
  /** The block the escrow was deployed in: event history starts there. */
  fromBlock: bigint;
}

const ARL_JOBS: JobToken = {
  symbol: "ARL",
  escrow: ARL.ARLJobs.address,
  token: ARL.ARLToken.address,
  decimals: 18,
  fromBlock: deployBlock(ARL.ARLJobs),
};

const USDC_JOBS: JobToken = {
  symbol: "USDC",
  escrow: "0xcF00D2Df276D179234A75582eCaa9185342A61B8",
  token: "0x833589fCD6eDb6E08f4c7C32D4f71b54bdA02913",
  decimals: 6,
  fromBlock: 63_068_959n,
};

/** The escrows of this build, ARL first. */
export const JOB_TOKENS: readonly JobToken[] = IS_MAINNET ? [ARL_JOBS, USDC_JOBS] : [ARL_JOBS];

/** The escrow of a job paid in `symbol` (ARL when the job does not say). */
export function jobToken(symbol: JobTokenSymbol | undefined): JobToken {
  return JOB_TOKENS.find((t) => t.symbol === (symbol ?? "ARL")) ?? ARL_JOBS;
}
