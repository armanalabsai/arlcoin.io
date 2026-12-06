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
  http,
  isAddress,
  parseAbi,
  type Address,
  type Hex,
} from "viem";
import { privateKeyToAccount } from "viem/accounts";
import { base, baseSepolia } from "viem/chains";

import { checkChain } from "./chain.ts";

/** Base Mainnet: the ARL-escrow evaluator and the verification queue. */
export const START_DEFAULTS = {
  rpc: "https://mainnet.base.org",
  evaluator: "0x752B276908cBAd2646144d5363Af89690682Fc29",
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
}

export type NextStep =
  { kind: "work" } | { kind: "stake"; amount: bigint } | { kind: "wait"; message: string };

/** What the validator does next, and what the operator is told while it waits. */
export function nextStep(s: ValidatorStatus, autoStake: boolean): NextStep {
  const amount = (v: bigint) => `${formatUnits(v, s.decimals)} ${s.symbol}`;
  if (!s.docker) {
    return { kind: "wait", message: "Docker is not running. Start Docker and leave it on." };
  }
  if (s.eth === 0n) {
    return {
      kind: "wait",
      message: `Send a little ETH on Base (0.001 is plenty) to ${s.address} for gas.`,
    };
  }
  if (s.stake >= s.minBond) return { kind: "work" };
  const missing = s.minBond - s.stake;
  if (s.wallet < missing) {
    return {
      kind: "wait",
      message: `Send at least ${amount(missing - s.wallet)} on Base to ${s.address}. It is staked for you.`,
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
  const client = createPublicClient({ transport: http(config.rpc) });
  return { account, client };
}

export async function readStatus(config: StartConfig, key: Hex): Promise<ValidatorStatus> {
  const { account, client } = clients(config, key);
  checkChain(await client.getChainId());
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
  };
}

/** Approves exactly `amount` and stakes it. Returns the stake transaction. */
async function stakeNow(config: StartConfig, key: Hex, amount: bigint): Promise<Hex> {
  const { account, client } = clients(config, key);
  const id = await client.getChainId();
  const chain = id === base.id ? base : { ...baseSepolia, id };
  const wallet = createWalletClient({ account, chain, transport: http(config.rpc) });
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
  const wallet = createWalletClient({ account, chain, transport: http(config.rpc) });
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
  log("working: accepting the jobs that name this validator and answering the queue");
  const watch = run([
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
    const stop = (other: typeof watch) => (code: number | null) => {
      other.kill();
      resolve(code ?? 1);
    };
    watch.on("exit", stop(queue));
    queue.on("exit", stop(watch));
  });
}
