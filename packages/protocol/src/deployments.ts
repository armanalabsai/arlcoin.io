// Where an arl-task/1 task is opened: the jobs escrow and verified evaluator for each payment token
// on Base Mainnet (docs/mainnet-services.md), and the USDC escrow on the other chains
// (docs/celo-bnb.md). One place to change when the escrows are redeployed.

import type { Address } from "viem";

import type { Token } from "./task.ts";

export interface TaskDeployment {
  chainId: number;
  /** The token the escrow is paid in. */
  token: Address;
  /** ARLJobs paid in `token`. */
  jobs: Address;
  /** ARLVerifiedEvaluator bound to `jobs`. */
  evaluator: Address;
  /** The evaluator's arbiter (the Arbiter Safe); it may not be client, provider or member. */
  arbiter: Address;
}

const ARBITER_SAFE: Address = "0x8FF6c3aD0991Ac848BFf5d0acD78BBc5e190466f";

/** Base Mainnet: escrows v2 (nonces 22 and 23) and evaluators v4 (nonces 29 and 30). */
export const BASE_MAINNET_TASK_DEPLOYMENTS: Record<Token, TaskDeployment> = {
  ARL: {
    chainId: 8453,
    token: "0xde91E6f39D50bBd875f831dcc1134A3D7f3aaDb4",
    jobs: "0xa45f9eCC89444CbDdF84A17c0ff520C56Bea735f",
    evaluator: "0x752B276908cBAd2646144d5363Af89690682Fc29",
    arbiter: ARBITER_SAFE,
  },
  USDC: {
    chainId: 8453,
    token: "0x833589fCD6eDb6E08f4c7C32D4f71b54bdA02913",
    jobs: "0xcF00D2Df276D179234A75582eCaa9185342A61B8",
    evaluator: "0x5341Eb853d864B4E9968C855CCcB778a7B1EB0B3",
    arbiter: ARBITER_SAFE,
  },
};

/** Same escrow and evaluator addresses on every other chain: one deployer, nonces 1 and 2. */
const OTHER_CHAIN_JOBS: Address = "0x9683B0DE06f52825E936367dCcf0A7f2aB2A005c";
const OTHER_CHAIN_EVALUATOR: Address = "0xF143953F828114cd0F96d1838976f359123b2A33";

const usdcOn = (chainId: number, token: Address): TaskDeployment => ({
  chainId,
  token,
  jobs: OTHER_CHAIN_JOBS,
  evaluator: OTHER_CHAIN_EVALUATOR,
  arbiter: ARBITER_SAFE,
});

/**
 * Celo, BNB Smart Chain, Arbitrum One, OP Mainnet, Polygon PoS and Ethereum: paid in the chain's USDC (ARL
 * stays on Base), from the run files in apps/dapp/public/plans. A client checks that the escrow has
 * code before it sends anything, so a chain not deployed yet fails before any transaction.
 */
export const OTHER_CHAIN_TASK_DEPLOYMENTS: Readonly<Record<number, TaskDeployment>> = {
  42_220: usdcOn(42_220, "0xcebA9300f2b948710d2653dD7B07f33A8B32118C"),
  56: usdcOn(56, "0x8AC76a51cc950d9822D68b83fE1Ad97B32Cd580d"),
  42_161: usdcOn(42_161, "0xaf88d065e77c8cC2239327C5EDb3A432268e5831"),
  10: usdcOn(10, "0x0b2C639c533813f4Aa9D7837CAf62653d097Ff85"),
  137: usdcOn(137, "0x3c499c542cEF5E3811e1192ce70d8cC03d5c3359"),
  1: usdcOn(1, "0xA0b86991c6218b36c1d19D4a2e9Eb0cE3606eB48"),
};

/** The deployment a task paid in `token` uses on `chainId`, or undefined (local chains, or ARL off Base). */
export function taskDeployment(chainId: number, token: Token): TaskDeployment | undefined {
  if (chainId === 8453) return BASE_MAINNET_TASK_DEPLOYMENTS[token];
  return token === "USDC" ? OTHER_CHAIN_TASK_DEPLOYMENTS[chainId] : undefined;
}
