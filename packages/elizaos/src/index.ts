// ARL Protocol plugin for ElizaOS (github.com/elizaOS/eliza).
//
//   import arlPlugin from "plugin-arl";      // the published package (github.com/armanalabsai/plugin-arl)
//   const character = { ...yours, plugins: [arlPlugin] };
//
// The actions are the AgentKit actions (packages/agentkit), which are the MCP server's tools
// (packages/mcp): the same checks, the same answers. The read actions send nothing.
// ARL_OPEN_TASK signs from the agent's own wallet (the EVM_PRIVATE_KEY setting the agent already
// has) and is offered only when the operator has set ARL_ALLOW_SPEND=true. Nothing here stores a
// key.
//
// The ElizaOS types below are the part of @elizaos/core this plugin uses, so the package builds
// without it and fits the version the agent runs.

import {
  createPublicClient,
  createWalletClient,
  http,
  type Hex,
  type PublicClient,
  type WalletClient,
} from "viem";
import { privateKeyToAccount } from "viem/accounts";
import { base } from "viem/chains";

import {
  arlActions,
  type ArlAction,
  type ArlActionOptions,
  type ArlWalletProvider,
  type Zod,
} from "../../agentkit/src/index.ts";

export interface ElizaRuntime {
  getSetting(key: string): unknown;
}
export interface ElizaMessage {
  content: { text?: string };
}
export interface ElizaActionResult {
  success: boolean;
  text?: string;
  data?: Record<string, ElizaValue>;
  error?: string;
}
/** A JSON value in an action's result. */
export type ElizaValue = string | number | boolean | null | object;
export interface ElizaParameterSchema {
  type: string;
  pattern?: string;
  enum?: string[];
  items?: ElizaParameterSchema;
}
export interface ElizaParameter {
  name: string;
  description: string;
  required: boolean;
  schema: ElizaParameterSchema;
}
export type ElizaCallback = (response: { text: string; actions?: string[] }) => Promise<unknown>;
export interface ElizaAction {
  name: string;
  similes: string[];
  description: string;
  /** What the planner extracts into `options.parameters` (ElizaOS 2). */
  parameters: ElizaParameter[];
  examples: { name: string; content: { text: string; actions?: string[] } }[][];
  validate(runtime: ElizaRuntime, message: ElizaMessage, state?: unknown): Promise<boolean>;
  handler(
    runtime: ElizaRuntime,
    message: ElizaMessage,
    state?: unknown,
    options?: Record<string, unknown>,
    callback?: ElizaCallback,
  ): Promise<ElizaActionResult>;
}
export interface ElizaPlugin {
  name: string;
  description: string;
  actions: ElizaAction[];
}

export interface ArlPluginOptions extends ArlActionOptions {
  /** The wallet the actions use; by default one built from the agent's settings. */
  wallet?: (runtime: ElizaRuntime) => ArlWalletProvider;
}

const DEFAULT_RPC = "https://mainnet.base.org";

// ElizaOS does not take zod schemas for actions, so the builders are stand-ins.
const described = {
  describe: () => described,
  regex: () => described,
  optional: () => described,
};
const noSchema: Zod = {
  object: () => described,
  string: () => described,
  array: () => described,
  record: () => described,
  unknown: () => described,
  enum: () => described,
};

const HEX32 = "^0x[0-9a-fA-F]{64}$";
const ADDRESS = "^0x[0-9a-fA-F]{40}$";
/** The parameters the actions take, by name. */
const PARAMS: Record<string, { description: string; schema: ElizaParameterSchema }> = {
  task: { description: "An arl-task/1 document", schema: { type: "object" } },
  evidence: { description: "An arl-evidence/2 document", schema: { type: "object" } },
  agentId: {
    description: "The agent's ERC-8004 number on Base, decimal",
    schema: { type: "string", pattern: "^[0-9]+$" },
  },
  token: {
    description: "The escrow's payment token",
    schema: { type: "string", enum: ["ARL", "USDC"] },
  },
  jobId: { description: "Job id, decimal", schema: { type: "string", pattern: "^[0-9]+$" } },
  signatures: {
    description: "The validators' signed verdicts, as the API returned them",
    schema: { type: "array", items: { type: "object" } },
  },
  requestId: {
    description: "The verification request id",
    schema: { type: "string", pattern: HEX32 },
  },
  specHash: {
    description: "The hash of the spec the work was checked against",
    schema: { type: "string", pattern: HEX32 },
  },
  deliverable: {
    description: "The hash of the delivered result",
    schema: { type: "string", pattern: HEX32 },
  },
  taskUri: {
    description: "https or ipfs URI where validators fetch the same task document",
    schema: { type: "string" },
  },
  provider: {
    description: "The agent or service doing the work",
    schema: { type: "string", pattern: ADDRESS },
  },
  committee: {
    description: "Staked validators, as many as the task's committee_size",
    schema: { type: "array", items: { type: "string", pattern: ADDRESS } },
  },
};

/** What each action needs, how people ask for it, and one example request. */
const ABOUT: Record<string, { needs: string[]; similes: string[]; ask: string }> = {
  arl_check_task: {
    needs: ["task"],
    similes: ["VALIDATE_ARL_TASK", "CHECK_TASK_POLICY"],
    ask: 'Check this ARL task: {"schema":"arl-task/1", ...}',
  },
  arl_list_policies: {
    needs: [],
    similes: ["ARL_POLICIES", "LIST_VERIFICATION_POLICIES"],
    ask: "Which ARL verification policies are there?",
  },
  arl_get_job: {
    needs: ["token", "jobId"],
    similes: ["ARL_JOB_STATUS", "READ_VERIFIED_JOB"],
    ask: "What is the status of ARL job 5?",
  },
  arl_check_evidence: {
    needs: ["evidence"],
    similes: ["VERIFY_ARL_EVIDENCE"],
    ask: 'Check this evidence package: {"schema":"arl-evidence/2", ...}',
  },
  arl_get_agent: {
    needs: ["agentId"],
    similes: ["CHECK_AGENT_RECORD", "LOOKUP_AGENT", "AGENT_TRUST_CHECK"],
    ask: "Before I pay agent 1221687, what is its verified record?",
  },
  arl_get_agent_score: {
    needs: ["agentId"],
    similes: ["AGENT_SCORE", "ARL_REPUTATION"],
    ask: "What is the ARL score of agent 1221687?",
  },
  arl_list_validators: {
    needs: [],
    similes: ["ARL_VALIDATORS", "LIST_STAKED_VALIDATORS"],
    ask: "Who are the ARL validators?",
  },
  arl_check_verdict: {
    needs: ["signatures", "requestId", "specHash", "deliverable"],
    similes: ["VERIFY_VERDICT", "CHECK_VALIDATOR_SIGNATURES"],
    ask: 'Did the validators approve this? {"signatures":[...],"requestId":"0x...", ...}',
  },
  arl_open_task: {
    needs: ["task", "taskUri", "provider", "committee"],
    similes: ["OPEN_VERIFIED_JOB", "HIRE_WITH_ESCROW", "FUND_ARL_JOB"],
    ask: 'Open this task as a verified job: {"task":{...},"taskUri":"https://...","provider":"0x...","committee":["0x...","0x...","0x..."]}',
  },
};

/** The first JSON object written in `text`, if there is one. */
function jsonIn(text: string): Record<string, unknown> | undefined {
  const start = text.indexOf("{");
  const end = text.lastIndexOf("}");
  if (start < 0 || end <= start) return undefined;
  try {
    const value: unknown = JSON.parse(text.slice(start, end + 1));
    return value !== null && typeof value === "object" && !Array.isArray(value)
      ? (value as Record<string, unknown>)
      : undefined;
  } catch {
    return undefined;
  }
}

/**
 * The action's arguments: the parameters ElizaOS extracted when it passes them, otherwise what
 * the message itself says (a JSON object, or the number and token named in a plain sentence).
 */
export function argsFor(
  name: string,
  text: string,
  options?: Record<string, unknown>,
): Record<string, unknown> {
  const given = options?.parameters;
  if (given !== null && typeof given === "object" && !Array.isArray(given)) {
    return given as Record<string, unknown>;
  }
  const json = jsonIn(text);
  if (json !== undefined) {
    if (name === "arl_check_task" && json.task === undefined) return { task: json };
    if (name === "arl_check_evidence" && json.evidence === undefined) return { evidence: json };
    return json;
  }
  const number = /\d+/.exec(text)?.[0];
  if (number === undefined) return {};
  if (name === "arl_get_agent" || name === "arl_get_agent_score") return { agentId: number };
  if (name === "arl_get_job")
    return { token: /\busdc\b/i.test(text) ? "USDC" : "ARL", jobId: number };
  return {};
}

/** A wallet on Base from the agent's own settings; the key is read only when something is sent. */
function walletFrom(runtime: ElizaRuntime): ArlWalletProvider {
  const setting = (key: string): string | undefined => {
    const v = runtime.getSetting(key);
    return typeof v === "string" && v !== "" ? v : undefined;
  };
  const transport = http(setting("ARL_RPC_URL") ?? DEFAULT_RPC, { timeout: 10_000 });
  let reader: PublicClient | undefined;
  const publicClient = (): PublicClient =>
    (reader ??= createPublicClient({ chain: base, transport }) as PublicClient);
  let signer: WalletClient | undefined;
  const account = () => {
    const key = setting("EVM_PRIVATE_KEY");
    if (key === undefined) throw new Error("the agent has no EVM_PRIVATE_KEY setting");
    return privateKeyToAccount((key.startsWith("0x") ? key : `0x${key}`) as Hex);
  };
  return {
    getAddress: () => account().address,
    getPublicClient: publicClient,
    sendTransaction: (tx) => {
      const from = account();
      signer ??= createWalletClient({ account: from, chain: base, transport });
      return signer.sendTransaction({ account: from, chain: base, ...tx });
    },
    waitForTransactionReceipt: (hash) => publicClient().waitForTransactionReceipt({ hash }),
    // ARL_MAX_BUDGET (base units per job) is required to open a job; ARL_ALLOWED_PROVIDERS is an
    // optional comma-separated list (security report 2026-12-13). ARL_MAX_BUDGET_TOKEN names the
    // token the maximum counts in, ARL or USDC (ARL when not set); a task paid in the other token
    // is refused (security report 2026-12-14).
    spendLimits: () => {
      const max = setting("ARL_MAX_BUDGET");
      if (max === undefined || !/^[0-9]+$/.test(max)) return undefined;
      const token = (setting("ARL_MAX_BUDGET_TOKEN") ?? "ARL").trim().toUpperCase();
      if (token !== "ARL" && token !== "USDC") return undefined;
      const providers = setting("ARL_ALLOWED_PROVIDERS")
        ?.split(",")
        .map((p) => p.trim())
        .filter((p) => p !== "");
      // ARL_MAX_TOTAL and ARL_ALLOWED_VALIDATORS are optional (security report 2026-12-31). A
      // total that cannot be read opens nothing, instead of running without it.
      const total = setting("ARL_MAX_TOTAL");
      if (total !== undefined && !/^[0-9]+$/.test(total)) return undefined;
      const validators = setting("ARL_ALLOWED_VALIDATORS")
        ?.split(",")
        .map((v) => v.trim())
        .filter((v) => v !== "");
      return {
        maxBudget: BigInt(max),
        token,
        ...(total !== undefined ? { maxTotal: BigInt(total) } : {}),
        ...(providers?.length ? { providers } : {}),
        ...(validators?.length ? { validators } : {}),
      };
    },
  };
}

function elizaAction(action: ArlAction, opts: ArlPluginOptions): ElizaAction {
  const about = ABOUT[action.name] ?? { needs: [], similes: [], ask: action.name };
  const name = action.name.toUpperCase();
  const spends = action.name === "arl_open_task";
  const wallet = opts.wallet ?? walletFrom;
  return {
    name,
    similes: about.similes,
    description: action.description,
    parameters: about.needs.flatMap((key) => {
      const p = PARAMS[key];
      return p ? [{ name: key, required: true, ...p }] : [];
    }),
    examples: [
      [
        { name: "{{user}}", content: { text: about.ask } },
        { name: "{{agent}}", content: { text: "Checking with ARL.", actions: [name] } },
      ],
    ],
    // The one action that spends is offered only when the operator has switched it on.
    validate: (runtime) =>
      Promise.resolve(!spends || String(runtime.getSetting("ARL_ALLOW_SPEND")) === "true"),
    async handler(runtime, message, _state, options, callback) {
      const fail = async (reason: string): Promise<ElizaActionResult> => {
        await callback?.({ text: reason, actions: [name] });
        return { success: false, text: reason, error: reason };
      };
      if (spends && String(runtime.getSetting("ARL_ALLOW_SPEND")) !== "true") {
        return fail("Opening jobs is off for this agent (ARL_ALLOW_SPEND is not true).");
      }
      const args = argsFor(action.name, message.content.text ?? "", options);
      const missing = about.needs.filter((k) => args[k] === undefined);
      if (missing.length > 0) return fail(`${name} needs ${missing.join(", ")}.`);
      try {
        const text = await action.invoke(wallet(runtime), args);
        await callback?.({ text, actions: [name] });
        return { success: true, text, data: JSON.parse(text) as Record<string, ElizaValue> };
      } catch (e) {
        return fail(e instanceof Error ? e.message : String(e));
      }
    },
  };
}

/** The plugin with other deployments, another Agent API or another wallet. */
export function createArlPlugin(opts: ArlPluginOptions = {}): ElizaPlugin {
  return {
    name: "arl",
    description:
      "ARL Protocol: check an agent's verified record before paying it, read verified jobs and open a job whose payment is released only after staked validators check the work, on Base",
    actions: arlActions(noSchema, opts).map((a) => elizaAction(a, opts)),
  };
}

export const arlPlugin: ElizaPlugin = createArlPlugin();
export default arlPlugin;
