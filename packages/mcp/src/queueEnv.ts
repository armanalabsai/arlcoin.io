// The request queue as the hosted functions run it, for the verification tools (verify.ts): the
// same D1 database and the same fee variables as the /api/v1/requests routes (functions/api/v1),
// called in-process instead of over https.

import type { Address, Hex } from "viem";

import {
  d1Store,
  handleQueue,
  type D1Like,
  type QueueFee,
  type StakeReader,
  type Transfer,
  type TransferReader,
} from "./queue.ts";
import type { QueueCall } from "./verify.ts";

/** The Pages variables the queue reads. */
export interface QueueEnv {
  VERIFICATION_DB?: D1Like;
  FEE_RECIPIENT?: string;
  FEE_USDC?: string;
  FEE_ARL?: string;
}

/** The fee for opening a request: off unless FEE_RECIPIENT and an amount are set. */
export function feeFromEnv(env: QueueEnv): QueueFee | undefined {
  const recipient = env.FEE_RECIPIENT;
  if (!recipient || !/^0x[0-9a-fA-F]{40}$/.test(recipient)) return undefined;
  const amount = (v: string | undefined) => (v && /^[0-9]{1,30}$/.test(v) ? BigInt(v) : undefined);
  const usdc = amount(env.FEE_USDC);
  const arl = amount(env.FEE_ARL);
  if (!usdc && !arl) return undefined;
  return {
    recipient: recipient as Address,
    ...(usdc ? { usdc } : {}),
    ...(arl ? { arl } : {}),
  };
}

const TRANSFER_TOPIC = "0xddf252ad1be2c89b69c2b068fc378daa952ba7f163c4a11628f55a4df523b3ef";

interface ReceiptReader {
  getTransactionReceipt(args: { hash: Hex }): Promise<{
    status: string;
    blockNumber: bigint;
    logs: readonly { address: Address; topics: readonly Hex[]; data: Hex }[];
  }>;
  getBlock(args: { blockNumber: bigint }): Promise<{ timestamp: bigint }>;
}

/** How old a fee payment may be, in seconds. */
export const PAYMENT_MAX_AGE_S = 24 * 60 * 60;

/** The ERC-20 transfers of a successful transaction; none when it failed or is unknown. */
export function transferReader(
  chain: ReceiptReader,
  now: () => number = () => Date.now() / 1000,
): TransferReader {
  return async (hash) => {
    let receipt;
    try {
      receipt = await chain.getTransactionReceipt({ hash });
    } catch {
      return [];
    }
    if (receipt.status !== "success") return [];
    // Security report 2026-12-14 (M-08): only a payment of the last 24 hours counts, so the
    // transfers the recipient received before cannot be presented as fees.
    try {
      const block = await chain.getBlock({ blockNumber: receipt.blockNumber });
      if (now() - Number(block.timestamp) > PAYMENT_MAX_AGE_S) return [];
    } catch {
      return [];
    }
    return receipt.logs
      .filter((l) => l.topics[0] === TRANSFER_TOPIC && l.topics.length === 3)
      .map((l): Transfer => ({
        token: l.address,
        from: `0x${(l.topics[1] as string).slice(26)}`,
        to: `0x${(l.topics[2] as string).slice(26)}`,
        amount: BigInt(l.data),
      }));
  };
}

const stakeOfAbi = [
  {
    type: "function",
    name: "stakeOf",
    stateMutability: "view",
    inputs: [{ name: "validator", type: "address" }],
    outputs: [{ type: "uint256" }],
  },
] as const;

interface ContractReader {
  readContract(args: {
    address: Address;
    abi: typeof stakeOfAbi;
    functionName: "stakeOf";
    args: readonly [Address];
  }): Promise<unknown>;
}

/** Reads a signer's stake on an evaluator, for the check made when a signature is posted. */
export function stakeReader(chain: ContractReader): StakeReader {
  return async (evaluator, signer) =>
    (await chain.readContract({
      address: evaluator,
      abi: stakeOfAbi,
      functionName: "stakeOf",
      args: [signer],
    })) as bigint;
}

/**
 * The queue for the tools of a hosted function. `env` returns the variables of the request being
 * served (they are only known inside the handler), or undefined before the first request.
 */
export function envQueue(
  env: () => QueueEnv | undefined,
  chain: ReceiptReader & ContractReader,
): QueueCall {
  const readTransfers = transferReader(chain);
  const readStake = stakeReader(chain);
  return (request) => {
    const e = env();
    if (!e?.VERIFICATION_DB) {
      return Promise.resolve(
        new Response(JSON.stringify({ error: "the request queue is not configured" }), {
          status: 503,
          headers: { "content-type": "application/json; charset=utf-8" },
        }),
      );
    }
    const fee = feeFromEnv(e);
    return handleQueue(request, d1Store(e.VERIFICATION_DB), {
      ...(fee ? { fee } : {}),
      readTransfers,
      readStake,
    });
  };
}
