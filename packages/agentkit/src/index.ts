// ARL Protocol actions for Coinbase AgentKit (github.com/coinbase/agentkit).
//
//   const agentkit = await AgentKit.from({           // AgentKit and customActionProvider
//     walletProvider,                                 // come from @coinbase/agentkit
//     actionProviders: [customActionProvider(arlActions(z))],
//   });
//
// where `z` is the zod namespace your AgentKit setup already uses (zod 3 or 4).
//
// The read actions are the MCP server's tools (packages/mcp): the same checks, the same answers.
// arl_open_task signs from the agent's own wallet, through its wallet provider, exactly the
// transactions arl_prepare_job and arl_prepare_funding return; nothing here holds a key. Pass the
// `z` your AgentKit setup uses, so the schemas are the zod version it expects.

import { decodeEventLog, type Address, type Hex } from "viem";

import {
  BASE_MAINNET_TASK_DEPLOYMENTS,
  openTaskAbi,
  type TaskDeployment,
  type Token,
} from "../../protocol/src/index.ts";
import { checkPayeeReceipt } from "../../mcp/src/payee.ts";
import { arlTools, type ChainReader } from "../../mcp/src/tools.ts";

/** The part of AgentKit's EvmWalletProvider these actions use. */
export interface ArlWalletProvider {
  getAddress(): string;
  sendTransaction(tx: { to: Address; data: Hex; value?: bigint }): Promise<Hex>;
  waitForTransactionReceipt(hash: Hex): Promise<unknown>;
  getPublicClient(): unknown;
  /** Limits the wallet's owner set for arl_open_task; overrides ArlActionOptions.spendLimits. */
  spendLimits?(): SpendLimits | undefined;
}

/**
 * What arl_open_task may spend (security report 2026-12-13: one message could fund an arbitrary
 * provider with the whole balance). Without limits the action sends nothing.
 */
export interface SpendLimits {
  /** Highest budget of one job, in the base units of `token`. */
  maxBudget: bigint;
  /**
   * Highest sum of all job budgets this process opens, in the same units (security report
   * 2026-12-31: a limit per job alone lets repeated calls spend the whole wallet). It counts from
   * zero again after a restart; keep in the wallet only what the agent may spend.
   */
  maxTotal?: bigint;
  /**
   * The token `maxBudget` counts in; a task paid in another token is refused (security report
   * 2026-12-14: a limit meant in ARL, 18 decimals, would otherwise let a USDC task, 6 decimals,
   * through at 10^12 times the size). ARL when not set.
   */
  token?: Token;
  /** Providers the wallet may pay; any provider when not set. */
  providers?: readonly string[];
  /** Validators the committee may be drawn from; any staked validator when not set. */
  validators?: readonly string[];
}

/** One action, in the shape AgentKit's customActionProvider takes. */
export interface ArlAction {
  name: string;
  description: string;
  schema: unknown;
  // Two parameters: AgentKit passes the wallet provider only to an invoke that declares both.
  invoke(walletProvider: ArlWalletProvider, args: Record<string, unknown>): Promise<string>;
}

interface Described {
  describe(description: string): unknown;
}

/** The zod builders the schemas use; zod 3 and zod 4 both provide them. */
export interface Zod {
  object(shape: Record<string, unknown>): unknown;
  string(): Described & { regex(pattern: RegExp): Described };
  array(item: never): Described;
  record(key: never, value: never): Described & { optional(): unknown };
  unknown(): unknown;
  enum(values: readonly [string, ...string[]]): Described;
}

export interface ArlActionOptions {
  /** Escrow and evaluator per token; Base Mainnet by default. */
  deployments?: Record<Token, TaskDeployment>;
  /** Wait between attempts while the RPC catches up with a new job, in ms. */
  retryDelayMs?: number;
  /** The ARL Agent API the agent and verdict actions read; arlcoin.io by default. */
  api?: string;
  /** The fetch those actions use; the global fetch by default. */
  fetch?: typeof fetch;
  /**
   * Optional: before arl_open_task sends anything, require a Proof Rail payee check
   * (https://proofrail.me) for the provider's wallet. Off when not set. Proof Rail checks the
   * payee only: whether a current public record proves control of the address. The receipt is
   * bought from Proof Rail (x402); nothing here pays for it.
   */
  /** Required for arl_open_task: the highest budget per job and, optionally, the providers. */
  spendLimits?: SpendLimits;
  proofRail?: {
    receipt: (wallet: string) => Promise<unknown>;
    /** Oldest receipt to accept, in hours. Default 24. */
    maxAgeHours?: number;
    /** For tests. */
    now?: () => number;
  };
}

const AGENT_API = "https://arlcoin.io/api/v1";

export class ArlActionError extends Error {
  override name = "ArlActionError";
}

type Tx = { step: string; to: Address; data: Hex };
type Log = { address: string; topics: [Hex, ...Hex[]]; data: Hex };

/** JSON for the model, with bigints as decimal strings. */
function answer(value: unknown): string {
  return JSON.stringify(value, (_, v: unknown) => (typeof v === "bigint" ? v.toString() : v));
}

function jobIdFrom(logs: Log[], jobs: Address): bigint | undefined {
  for (const log of logs) {
    if (log.address.toLowerCase() !== jobs.toLowerCase()) continue;
    try {
      const ev = decodeEventLog({ abi: openTaskAbi, eventName: "JobCreated", ...log });
      return ev.args.jobId;
    } catch {
      // another event of the escrow
    }
  }
  return undefined;
}

export function arlActions(z: Zod, opts: ArlActionOptions = {}): ArlAction[] {
  const deployments = opts.deployments ?? BASE_MAINNET_TASK_DEPLOYMENTS;
  const retryDelayMs = opts.retryDelayMs ?? 2000;
  let spent = 0n; // the sum of the budgets arl_open_task has started to spend
  const api = (opts.api ?? AGENT_API).replace(/\/$/, "");
  const fetchFn = opts.fetch ?? fetch;

  /** One call to the Agent API; a refusal becomes an error with the API's reason. */
  async function agentApi(path: string, body?: unknown): Promise<unknown> {
    const res = await fetchFn(`${api}${path}`, {
      method: body === undefined ? "GET" : "POST",
      headers: body === undefined ? {} : { "content-type": "application/json" },
      ...(body === undefined ? {} : { body: JSON.stringify(body) }),
    });
    const json = (await res.json().catch(() => ({}))) as { error?: string };
    if (!res.ok) throw new ArlActionError(json.error ?? `the Agent API answered ${res.status}`);
    return json;
  }

  async function run(wp: ArlWalletProvider, name: string, args: Record<string, unknown>) {
    const chain = wp.getPublicClient() as ChainReader;
    const tool = arlTools({ chain, deployments }).find((t) => t.name === name);
    if (!tool) throw new ArlActionError(`no tool ${name}`);
    return tool.run(args);
  }

  const address = () => z.string().regex(/^0x[0-9a-fA-F]{40}$/);
  const doc = (what: string) => z.record(z.string() as never, z.unknown() as never).describe(what);
  const task = () =>
    doc("An arl-task/1 document (spec/arl-task/v0.1.0 in github.com/armanalabsai/arlcoin.io)");
  const policy = () => z.record(z.string() as never, z.unknown() as never).optional();
  const bytes32 = (what: string) =>
    z
      .string()
      .regex(/^0x[0-9a-fA-F]{64}$/)
      .describe(what);
  const agentNumber = () =>
    z
      .string()
      .regex(/^[0-9]+$/)
      .describe("The agent's ERC-8004 number on Base, decimal, for example 1221687");

  const fromApi = (
    name: string,
    description: string,
    shape: Record<string, unknown>,
    call: (args: Record<string, unknown>) => Promise<unknown>,
  ): ArlAction => ({
    name,
    description,
    schema: z.object(shape),
    // The wallet provider is not used: these actions only read the Agent API.
    async invoke(_walletProvider, args) {
      return answer(await call(args));
    },
  });

  const agentApiActions: ArlAction[] = [
    fromApi(
      "arl_get_agent",
      "Look up an AI agent by its ERC-8004 number on Base before hiring, paying or trusting it: whether it is registered, its owner, and its verified record on ARL (jobs approved, rejected and expired after staked validators checked the work) with its score. The name and description are the owner's own claims, not facts. Sends nothing.",
      { agentId: agentNumber() },
      (a) => agentApi(`/agents/${String(a.agentId)}`),
    ),
    fromApi(
      "arl_get_agent_score",
      "Read an agent's ARL score (arl-reputation/1): 0 to 10000 from verified outcomes only, null below 3 outcomes from 2 distinct clients, with the outcomes it is based on. Sends nothing.",
      { agentId: agentNumber() },
      (a) => agentApi(`/agents/${String(a.agentId)}/score`),
    ),
    fromApi(
      "arl_list_validators",
      "List the validators staked on ARL's verified evaluators on Base Mainnet: stake, jobs accepted, votes and slashes. Use it to choose a committee or to see who checks the work. Sends nothing.",
      {},
      () => agentApi("/validators"),
    ),
    fromApi(
      "arl_check_verdict",
      "Verification without escrow: decide whether enough staked ARL validators approved a deliverable. Pass the signed verdicts collected for one request; returns approved, rejected or undecided. Release your own payment only on approved, only for a request id you made yourself, and once per request. Sends nothing.",
      {
        signatures: z
          .array(z.record(z.string() as never, z.unknown() as never) as never)
          .describe("The validators' signed verdicts, as the API returned them"),
        requestId: bytes32("The verification request id"),
        specHash: bytes32("The hash of the spec the work was checked against"),
        deliverable: bytes32("The hash of the delivered result"),
      },
      (a) =>
        agentApi("/verdicts/check", {
          signatures: a.signatures,
          requestId: a.requestId,
          specHash: a.specHash,
          deliverable: a.deliverable,
        }),
    ),
  ];

  const readOnly = (
    name: string,
    description: string,
    shape: Record<string, unknown>,
  ): ArlAction => ({
    name,
    description,
    schema: z.object(shape),
    async invoke(walletProvider, args) {
      return answer(await run(walletProvider, name, args));
    },
  });

  const openTask: ArlAction = {
    name: "arl_open_task",
    description:
      "Open an arl-task/1 task as a verified job on Base Mainnet, paid from this wallet: validates the task against its policy, then creates the job and configures, budgets, approves and funds it (five transactions). The wallet needs the budget in the task's token (ARL or USDC) and ETH for gas. The provider then approves the committee and the validators check the work.",
    schema: z.object({
      task: task(),
      taskUri: z
        .string()
        .describe("https or ipfs URI where validators fetch the same task document"),
      provider: address().describe("The agent or service doing the work"),
      committee: z
        .array(address() as never)
        .describe("Staked validators, as many as the task's committee_size"),
      policy: policy(),
    }),
    async invoke(walletProvider, args) {
      const limits = walletProvider.spendLimits?.() ?? opts.spendLimits;
      if (!limits) {
        throw new ArlActionError(
          "arl_open_task needs spend limits (a maximum budget per job); nothing was sent",
        );
      }
      const payment = (args.task as { payment?: { budget?: unknown } } | undefined)?.payment;
      let budget: bigint;
      try {
        const raw = payment?.budget;
        if (typeof raw !== "string" && typeof raw !== "number" && typeof raw !== "bigint") {
          throw new Error("no budget");
        }
        budget = BigInt(raw);
      } catch {
        throw new ArlActionError(
          "the task's payment.budget is not a whole number; nothing was sent",
        );
      }
      if (budget > limits.maxBudget) {
        throw new ArlActionError(
          `the budget ${budget.toString()} is above the limit of ${limits.maxBudget.toString()}; nothing was sent`,
        );
      }
      if (
        limits.providers &&
        !limits.providers.some((p) => p.toLowerCase() === String(args.provider).toLowerCase())
      ) {
        throw new ArlActionError(
          `${String(args.provider)} is not an allowed provider; nothing was sent`,
        );
      }
      if (limits.validators) {
        const allowed = new Set(limits.validators.map((v) => v.toLowerCase()));
        const committee: unknown[] = Array.isArray(args.committee)
          ? args.committee
          : [args.committee];
        const other = committee.find((v) => !allowed.has(String(v).toLowerCase()));
        if (other !== undefined) {
          throw new ArlActionError(
            `${JSON.stringify(other)} is not an allowed validator; nothing was sent`,
          );
        }
      }
      const input = { ...args, client: walletProvider.getAddress() };
      // Validates the task and its policy; throws before anything is sent.
      const prepared = (await run(walletProvider, "arl_prepare_job", input)) as {
        taskHash: Hex;
        token: Token;
        transactions: Tx[];
      };
      const limitToken = limits.token ?? "ARL";
      if (prepared.token !== limitToken) {
        throw new ArlActionError(
          `the task is paid in ${prepared.token}, but the spend limit counts in ${limitToken}; nothing was sent`,
        );
      }
      const create = prepared.transactions[0];
      if (!create) throw new ArlActionError("no createJob transaction was prepared");
      // Optional Proof Rail payee check on the provider's wallet, before any transaction.
      let proofRail: unknown;
      if (opts.proofRail) {
        const provider = String(args.provider);
        const receipt = await opts.proofRail.receipt(provider);
        if (receipt === undefined || receipt === null) {
          throw new ArlActionError(
            `no Proof Rail payee check receipt for ${provider}; nothing was sent`,
          );
        }
        const pr = await checkPayeeReceipt(
          receipt,
          provider,
          opts.proofRail.maxAgeHours ?? 24,
          (opts.proofRail.now ?? Date.now)(),
        );
        if (!pr.accepted) {
          throw new ArlActionError(
            `Proof Rail payee check: ${pr.problems.join("; ")}; nothing was sent`,
          );
        }
        proofRail = { receiptId: pr.receiptId, recordUrl: pr.recordUrl, checkedAt: pr.checkedAt };
      }
      const jobs = deployments[prepared.token].jobs;

      // Counted before the first transaction, so calls made at the same time cannot pass together;
      // a job that fails later stays counted, since its funding may have gone through.
      if (limits.maxTotal !== undefined && spent + budget > limits.maxTotal) {
        throw new ArlActionError(
          `this job would bring the total to ${(spent + budget).toString()}, above the limit of ${limits.maxTotal.toString()}; nothing was sent`,
        );
      }
      spent += budget;

      const sent: Record<string, Hex> = {};
      const send = async (tx: Tx): Promise<Log[]> => {
        const hash = await walletProvider.sendTransaction({ to: tx.to, data: tx.data, value: 0n });
        const receipt = (await walletProvider.waitForTransactionReceipt(hash)) as {
          status?: string;
          logs?: Log[];
        };
        if (receipt.status !== "success") throw new ArlActionError(`${tx.step} reverted: ${hash}`);
        sent[tx.step] = hash;
        return receipt.logs ?? [];
      };

      const jobId = jobIdFrom(await send(create), jobs);
      if (jobId === undefined) {
        throw new ArlActionError("the job was created but its id could not be read");
      }

      // The RPC can lag a block behind the new job. The funding step refuses a job that is not
      // this task's, so retrying it is safe.
      let funding: { transactions: Tx[] } | undefined;
      for (let attempt = 1; funding === undefined; attempt++) {
        try {
          funding = (await run(walletProvider, "arl_prepare_funding", {
            ...input,
            jobId: jobId.toString(),
          })) as { transactions: Tx[] };
        } catch (e) {
          if (attempt >= 5) throw e;
          await new Promise((r) => setTimeout(r, retryDelayMs));
        }
      }
      for (const tx of funding.transactions) await send(tx);
      return answer({
        jobId,
        taskHash: prepared.taskHash,
        token: prepared.token,
        escrow: jobs,
        transactions: sent,
        ...(proofRail ? { proofRail } : {}),
        next: "The provider approves the committee on the evaluator; the validators accept, check the work and vote.",
      });
    },
  };

  return [
    readOnly(
      "arl_check_task",
      "Validate an arl-task/1 task and check it against its arl-policy/1 policy. Returns the task hash, the hash committed on chain and the policy verdict. Sends nothing.",
      { task: task(), policy: policy() },
    ),
    readOnly(
      "arl_list_policies",
      "List the built-in arl-policy/1 verification policies with their hashes: the workload classes, tiers, committee sizes, windows and evidence each allows.",
      {},
    ),
    readOnly(
      "arl_get_job",
      "Read a job on the ARL escrow (ARL or USDC) on Base Mainnet: status, parties, budget, deadline and, for a verified job, the committee and its verdict, at one block the answer names.",
      {
        token: z.enum(["ARL", "USDC"]).describe("The escrow's payment token"),
        jobId: z
          .string()
          .regex(/^[0-9]+$/)
          .describe("Job id, decimal"),
      },
    ),
    readOnly(
      "arl_check_evidence",
      "Check an arl-evidence/2 package offline: that the settlement record, the task, the proof and the policy agree. Returns the outcome and the vote counts.",
      { evidence: doc("An arl-evidence/2 document") },
    ),
    ...agentApiActions,
    openTask,
  ];
}
