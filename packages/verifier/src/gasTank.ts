// The validator's side of the gas tank (contracts/src/ARLGasTank.sol): when ARL_GAS_TANK names a
// tank that lists this validator and its gas is under the tank's low mark, the validator asks
// for a refill itself, so nobody has to send it ether by hand. The call is simulated first: a
// refill the tank would refuse (empty tank, stale price) costs no gas.
import {
  type Address,
  type Hex,
  createPublicClient,
  createWalletClient,
  isAddress,
  parseAbi,
} from "viem";
import { privateKeyToAccount } from "viem/accounts";
import { base, baseSepolia } from "viem/chains";

import { rpcTransport } from "./chain.ts";

export const gasTankAbi = parseAbi([
  "function listed(address wallet) view returns (bool)",
  "function lastRefill(address wallet) view returns (uint256)",
  "function lowMark() view returns (uint256)",
  "function MIN_INTERVAL() view returns (uint256)",
  "function refill(address wallet) returns (uint256 etherSent)",
]);

/** The tank named in ARL_GAS_TANK; none when it is unset. */
export function gasTankOf(env: NodeJS.ProcessEnv): Address | undefined {
  const value = env.ARL_GAS_TANK?.trim();
  if (value === undefined || value === "") return undefined;
  if (!isAddress(value)) throw new Error("ARL_GAS_TANK is not an address");
  return value;
}

export interface GasTankView {
  /** Whether the tank lists this wallet. */
  listed: boolean;
  /** The wallet's ether, in wei. */
  balance: bigint;
  /** The tank refills a wallet under this many wei. */
  lowMark: bigint;
  /** When the tank last refilled this wallet (0 when it never did). */
  lastRefill: bigint;
  /** The tank's shortest time between two refills of one wallet, in seconds. */
  minInterval: bigint;
  now: bigint;
}

/** Whether the tank would take a refill of this wallet now. */
export function refillDue(v: GasTankView): boolean {
  if (!v.listed || v.balance >= v.lowMark) return false;
  return v.lastRefill === 0n || v.now - v.lastRefill >= v.minInterval;
}

/**
 * Asks the tank for a refill when one is due. Returns the transaction, or undefined when none
 * was sent. A failure is only a missed refill: the validator keeps working, and asks again.
 */
export async function refillWhenLow(
  rpc: string,
  tank: Address,
  key: Hex,
  log: (line: string) => void,
): Promise<Hex | undefined> {
  try {
    const account = privateKeyToAccount(key);
    const client = createPublicClient({ transport: rpcTransport(rpc) });
    const read = { address: tank, abi: gasTankAbi } as const;
    const [listed, lastRefill, lowMark, minInterval, balance, block] = await Promise.all([
      client.readContract({ ...read, functionName: "listed", args: [account.address] }),
      client.readContract({ ...read, functionName: "lastRefill", args: [account.address] }),
      client.readContract({ ...read, functionName: "lowMark" }),
      client.readContract({ ...read, functionName: "MIN_INTERVAL" }),
      client.getBalance({ address: account.address }),
      client.getBlock(),
    ]);
    const due = refillDue({
      listed,
      balance,
      lowMark,
      lastRefill,
      minInterval,
      now: block.timestamp,
    });
    if (!due) return undefined;
    const id = await client.getChainId();
    const chain = id === base.id ? base : { ...baseSepolia, id };
    const { request } = await client.simulateContract({
      ...read,
      functionName: "refill",
      args: [account.address],
      account,
      chain,
    });
    const wallet = createWalletClient({ account, chain, transport: rpcTransport(rpc) });
    const hash = await wallet.writeContract(request);
    await client.waitForTransactionReceipt({ hash });
    log(`gas refilled from the tank in transaction ${hash}`);
    return hash;
  } catch (error) {
    log(`the gas tank gave no refill: ${(error as Error).message.split("\n")[0] ?? ""}`);
    return undefined;
  }
}
