// `arl-verifier start`: the whole validator in one command. It tells the operator what is still
// missing (Docker, gas, ARL), stakes the ARL that arrives in the validator account, and then runs
// `watch` and `serve-queue` together. Base Mainnet is the default; nothing but the key is needed.

import { execFile, spawn } from "node:child_process";
import { mkdir } from "node:fs/promises";
import { join } from "node:path";
import { fileURLToPath } from "node:url";

import {
  createPublicClient,
  createWalletClient,
  formatEther,
  formatUnits,
  isAddress,
  parseAbi,
  type Address,
  type Hex,
} from "viem";
import { privateKeyToAccount } from "viem/accounts";
import { base, baseSepolia } from "viem/chains";

import { checkChain, rpcTransport } from "./chain.ts";
import { gasTankOf, refillWhenLow } from "./gasTank.ts";

/** Base Mainnet: the ARL-escrow evaluator and the verification queue. */
export const START_DEFAULTS = {
  rpc: "https://mainnet.base.org",
  evaluator: "0xb4e5957Db8A5718c5ed30249570dB11CD7A3d6b0",
  queueApi: "https://arlcoin.io/api/v1",
} as const;

const stakeAbi = parseAbi([
  "function stakeToken() view returns (address)",
  "function minBond() view returns (uint96)",
  "function stakeOf(address validator) view returns (uint256)",
  "function lockedOf(address validator) view returns (uint256)",
  "function stake(uint256 amount)",
  "function unstake(uint256 amount)",
]);

const tokenAbi = parseAbi([
  "function balanceOf(address account) view returns (uint256)",
  "function decimals() view returns (uint8)",
  "function symbol() view returns (string)",
  "function approve(address spender, uint256 amount) returns (bool)",
  "function transfer(address to, uint256 amount) returns (bool)",
]);

export interface StartConfig {
  rpc: string;
  evaluator: Address;
  queueApi: string;
  stateDir: string;
  /** Stake the stake token that sits in the validator account (ARL_AUTO_STAKE, on by default). */
  autoStake: boolean;
  /**
   * ARL_MODE=queue: answer verification requests only. No job is accepted, so no bond is ever
   * locked and nothing can be lost by being switched off.
   */
  queueOnly: boolean;
}

export function startConfig(env: NodeJS.ProcessEnv): StartConfig {
  const evaluator = env.ARL_EVALUATOR?.trim() || START_DEFAULTS.evaluator;
  if (!isAddress(evaluator)) throw new Error("ARL_EVALUATOR is not an address");
  return {
    rpc: env.ARL_RPC?.trim() || START_DEFAULTS.rpc,
    evaluator,
    queueApi: env.ARL_QUEUE_API?.trim() || START_DEFAULTS.queueApi,
    stateDir: env.ARL_STATE_DIR?.trim() || ".",
    autoStake: env.ARL_AUTO_STAKE !== "0",
    queueOnly: env.ARL_MODE?.trim() === "queue",
  };
}

export interface ValidatorStatus {
  address: Address;
  docker: boolean;
  /** Gas balance in wei. */
  eth: bigint;
  /** Stake token in the validator account, not yet staked. */
  wallet: bigint;
  stake: bigint;
  locked: bigint;
  minBond: bigint;
  decimals: number;
  symbol: string;
  /** The chain the validator runs on; Base when left out. */
  chainId?: number;
}

/** The chain's name and gas token, for the operator's messages. */
const NETWORKS: Record<number, { name: string; gas: string; enough: string }> = {
  8_453: { name: "Base", gas: "ETH", enough: "0.001" },
  42_220: { name: "Celo", gas: "CELO", enough: "2" },
  56: { name: "BNB Chain", gas: "BNB", enough: "0.002" },
  42_161: { name: "Arbitrum", gas: "ETH", enough: "0.001" },
  10: { name: "Optimism", gas: "ETH", enough: "0.001" },
  137: { name: "Polygon", gas: "POL", enough: "2" },
  1: { name: "Ethereum", gas: "ETH", enough: "0.005" },
};

export function networkOf(chainId: number | undefined): {
  name: string;
  gas: string;
  enough: string;
} {
  return (
    NETWORKS[chainId ?? 8_453] ?? {
      name: `chain ${String(chainId)}`,
      gas: "gas",
      enough: "a little",
    }
  );
}

export type NextStep =
  { kind: "work" } | { kind: "stake"; amount: bigint } | { kind: "wait"; message: string };

/** What the validator does next, and what the operator is told while it waits. */
export function nextStep(s: ValidatorStatus, autoStake: boolean): NextStep {
  const amount = (v: bigint) => `${formatUnits(v, s.decimals)} ${s.symbol}`;
  const net = networkOf(s.chainId);
  if (!s.docker) {
    return { kind: "wait", message: "Docker is not running. Start Docker and leave it on." };
  }
  if (s.eth === 0n) {
    return {
      kind: "wait",
      message: `Send a little ${net.gas} on ${net.name} (${net.enough} is plenty) to ${s.address} for gas.`,
    };
  }
  if (s.stake >= s.minBond) return { kind: "work" };
  const missing = s.minBond - s.stake;
  if (s.wallet < missing) {
    return {
      kind: "wait",
      message: `Send at least ${amount(missing - s.wallet)} on ${net.name} to ${s.address}. It is staked for you.`,
    };
  }
  if (!autoStake) {
    return {
      kind: "wait",
      message: `Stake at least ${amount(missing)} from ${s.address} (ARL_AUTO_STAKE is off).`,
    };
  }
  return { kind: "stake", amount: s.wallet };
}

/** One line a person can read: balances and the stake. */
export function statusLine(s: ValidatorStatus): string {
  const amount = (v: bigint) => `${formatUnits(v, s.decimals)} ${s.symbol}`;
  return (
    `validator ${s.address}: staked ${amount(s.stake)} (${amount(s.locked)} locked in jobs), ` +
    `${amount(s.wallet)} unstaked, ${formatEther(s.eth)} ETH for gas, ` +
    `Docker ${s.docker ? "running" : "not running"}`
  );
}

function dockerRunning(): Promise<boolean> {
  return new Promise((resolve) => {
    execFile(
      "docker",
      ["version", "--format", "{{.Server.Version}}"],
      { timeout: 20_000 },
      (error) => {
        resolve(error === null);
      },
    );
  });
}

function clients(config: StartConfig, key: Hex) {
  const account = privateKeyToAccount(key);
  const client = createPublicClient({ transport: rpcTransport(config.rpc) });
  return { account, client };
}

export async function readStatus(config: StartConfig, key: Hex): Promise<ValidatorStatus> {
  const { account, client } = clients(config, key);
  const chainId = await client.getChainId();
  checkChain(chainId);
  const evaluator = { address: config.evaluator, abi: stakeAbi } as const;
  const [token, minBond, stake, locked, eth, docker] = await Promise.all([
    client.readContract({ ...evaluator, functionName: "stakeToken" }),
    client.readContract({ ...evaluator, functionName: "minBond" }),
    client.readContract({ ...evaluator, functionName: "stakeOf", args: [account.address] }),
    client.readContract({ ...evaluator, functionName: "lockedOf", args: [account.address] }),
    client.getBalance({ address: account.address }),
    dockerRunning(),
  ]);
  const erc20 = { address: token, abi: tokenAbi } as const;
  const [wallet, decimals, symbol] = await Promise.all([
    client.readContract({ ...erc20, functionName: "balanceOf", args: [account.address] }),
    client.readContract({ ...erc20, functionName: "decimals" }),
    client.readContract({ ...erc20, functionName: "symbol" }),
  ]);
  return {
    address: account.address,
    docker,
    eth,
    wallet,
    stake,
    locked,
    minBond,
    decimals,
    symbol,
    chainId,
  };
}

/** Approves exactly `amount` and stakes it. Returns the stake transaction. */
async function stakeNow(config: StartConfig, key: Hex, amount: bigint): Promise<Hex> {
  const { account, client } = clients(config, key);
  const id = await client.getChainId();
  const chain = id === base.id ? base : { ...baseSepolia, id };
  const wallet = createWalletClient({ account, chain, transport: rpcTransport(config.rpc) });
  const token = await client.readContract({
    address: config.evaluator,
    abi: stakeAbi,
    functionName: "stakeToken",
  });
  const approval = await wallet.writeContract({
    address: token,
    abi: tokenAbi,
    functionName: "approve",
    args: [config.evaluator, amount],
  });
  await client.waitForTransactionReceipt({ hash: approval });
  const staked = await wallet.writeContract({
    address: config.evaluator,
    abi: stakeAbi,
    functionName: "stake",
    args: [amount],
  });
  await client.waitForTransactionReceipt({ hash: staked });
  return staked;
}

/**
 * Takes the validator's stake token home: unstakes everything that no accepted job has locked,
 * then sends the account's whole balance of that token to `to`. Returns what was sent.
 */
export async function withdrawAll(
  config: StartConfig,
  key: Hex,
  to: Address,
): Promise<{ unstaked: bigint; sent: bigint; transaction: Hex | null }> {
  const { account, client } = clients(config, key);
  const id = await client.getChainId();
  checkChain(id);
  const chain = id === base.id ? base : { ...baseSepolia, id };
  const wallet = createWalletClient({ account, chain, transport: rpcTransport(config.rpc) });
  const evaluator = { address: config.evaluator, abi: stakeAbi } as const;
  const [token, stake, locked] = await Promise.all([
    client.readContract({ ...evaluator, functionName: "stakeToken" }),
    client.readContract({ ...evaluator, functionName: "stakeOf", args: [account.address] }),
    client.readContract({ ...evaluator, functionName: "lockedOf", args: [account.address] }),
  ]);
  const unstaked = stake - locked;
  if (unstaked > 0n) {
    const hash = await wallet.writeContract({
      ...evaluator,
      functionName: "unstake",
      args: [unstaked],
    });
    await client.waitForTransactionReceipt({ hash });
  }
  const erc20 = { address: token, abi: tokenAbi } as const;
  const sent = await client.readContract({
    ...erc20,
    functionName: "balanceOf",
    args: [account.address],
    blockTag: "latest",
  });
  if (sent === 0n) return { unstaked, sent, transaction: null };
  const transaction = await wallet.writeContract({
    ...erc20,
    functionName: "transfer",
    args: [to, sent],
  });
  await client.waitForTransactionReceipt({ hash: transaction });
  return { unstaked, sent, transaction };
}

/** EIP-712 form of the "online" note (packages/mcp/src/presence.ts reads the same). */
export const PRESENCE_TYPES = {
  Online: [
    { name: "evaluator", type: "address" },
    { name: "at", type: "uint256" },
  ],
} as const;
export const PRESENCE_DOMAIN = {
  name: "ARL validator presence",
  version: "1",
  chainId: 8453,
} as const;
const PRESENCE_INTERVAL_MS = 5 * 60_000;
const GAS_INTERVAL_MS = 60 * 60_000;

/** The signed note that tells clients this validator is running now. */
export async function presenceNote(key: Hex, evaluator: Address, at: number) {
  const signature = await privateKeyToAccount(key).signTypedData({
    domain: PRESENCE_DOMAIN,
    types: PRESENCE_TYPES,
    primaryType: "Online",
    message: { evaluator, at: BigInt(at) },
  });
  return { evaluator, at, signature };
}

/** Posts the note; a failure is only a missed note, the validator keeps working. */
async function sayOnline(config: StartConfig, key: Hex): Promise<void> {
  try {
    const note = await presenceNote(key, config.evaluator, Math.floor(Date.now() / 1000));
    await fetch(`${config.queueApi.replace(/\/$/, "")}/validators/online`, {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify(note),
      signal: AbortSignal.timeout(20_000),
    });
  } catch {
    // Offline for a moment, or the endpoint is not there: nothing depends on it.
  }
}

/** EIP-712 form of the operator statement (packages/mcp/src/operators.ts reads the same). */
export const OPERATOR_TYPES = {
  Operator: [
    { name: "operator", type: "string" },
    { name: "network", type: "string" },
    { name: "url", type: "string" },
    { name: "at", type: "uint256" },
  ],
} as const;
export const OPERATOR_DOMAIN = {
  name: "ARL validator operator",
  version: "1",
  chainId: 8453,
} as const;

/** The signed statement of who runs this validator and on which network. */
export async function operatorStatement(
  key: Hex,
  who: { operator: string; network: string; url?: string },
  at: number,
) {
  const message = { operator: who.operator, network: who.network, url: who.url ?? "" };
  const signature = await privateKeyToAccount(key).signTypedData({
    domain: OPERATOR_DOMAIN,
    types: OPERATOR_TYPES,
    primaryType: "Operator",
    message: { ...message, at: BigInt(at) },
  });
  return { ...message, at, signature };
}

/** Posts the statement and returns the API's answer. */
export async function sayOperator(
  config: Pick<StartConfig, "queueApi">,
  key: Hex,
  who: { operator: string; network: string; url?: string },
): Promise<{ status: number; body: unknown }> {
  const statement = await operatorStatement(key, who, Math.floor(Date.now() / 1000));
  const res = await fetch(`${config.queueApi.replace(/\/$/, "")}/validators/operator`, {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: JSON.stringify(statement),
    signal: AbortSignal.timeout(20_000),
  });
  return { status: res.status, body: await res.json().catch(() => null) };
}

const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));

/**
 * Waits until the validator can work (staking what arrives), then runs `watch` and `serve-queue`
 * as two child processes. Returns the exit code when either stops, so that a service manager
 * restarts the validator as a whole.
 */
export async function runValidator(
  env: NodeJS.ProcessEnv,
  key: Hex,
  log: (line: string) => void,
): Promise<number> {
  const config = startConfig(env);
  await mkdir(config.stateDir, { recursive: true });
  let told = "";
  for (;;) {
    let step: NextStep;
    try {
      const status = await readStatus(config, key);
      step = nextStep(status, config.autoStake);
      if (step.kind === "work") {
        log(statusLine(status));
        break;
      }
      if (step.kind === "stake") {
        log(`staking ${formatUnits(step.amount, status.decimals)} ${status.symbol}`);
        log(`staked in transaction ${await stakeNow(config, key, step.amount)}`);
        continue;
      }
    } catch (error) {
      step = { kind: "wait", message: `not ready: ${(error as Error).message}` };
    }
    // The same request is not repeated every minute.
    if (step.message !== told) log(step.message);
    told = step.message;
    await sleep(60_000);
  }

  const cli = fileURLToPath(new URL("./cli.ts", import.meta.url));
  const childEnv = { ...env, ARL_VALIDATOR_KEY: key };
  const run = (args: string[]) =>
    spawn(process.execPath, [cli, ...args], { stdio: "inherit", env: childEnv });
  // Clients name committees from the validators that said so lately. A queue-only validator
  // takes no seat, so it does not announce itself.
  const beat = config.queueOnly
    ? null
    : setInterval(() => void sayOnline(config, key), PRESENCE_INTERVAL_MS);
  if (beat) void sayOnline(config, key);
  // ARL_GAS_TANK: a tank that lists this validator keeps its gas up; it is asked once an hour.
  const tank = gasTankOf(env);
  const gas = tank
    ? setInterval(() => void refillWhenLow(config.rpc, tank, key, log), GAS_INTERVAL_MS)
    : null;
  if (tank) void refillWhenLow(config.rpc, tank, key, log);
  log(
    config.queueOnly
      ? "working: answering the verification queue only (ARL_MODE=queue); no job is accepted"
      : "working: accepting the jobs that name this validator and answering the queue",
  );
  const watch = config.queueOnly
    ? null
    : run([
        "watch",
        config.rpc,
        config.evaluator,
        env.ARL_FROM_BLOCK?.trim() || "-20000",
        join(config.stateDir, "watch-state.json"),
      ]);
  const queue = run([
    "serve-queue",
    config.queueApi,
    config.evaluator,
    join(config.stateDir, "queue-state.json"),
  ]);
  return new Promise((resolve) => {
    const stop = (other: typeof queue | null) => (code: number | null) => {
      if (beat) clearInterval(beat);
      if (gas) clearInterval(gas);
      other?.kill();
      resolve(code ?? 1);
    };
    watch?.on("exit", stop(queue));
    queue.on("exit", stop(watch));
  });
}
