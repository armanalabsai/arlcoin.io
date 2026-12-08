// ARL Protocol tools for the AI SDK (ai-sdk.dev).
//
//   import { generateText, isStepCount } from "ai";
//   import { arlTools } from "arl-ai-sdk";
//
//   const { text } = await generateText({
//     model,
//     prompt: "Can I trust ERC-8004 agent 1221687 with a paid job?",
//     tools: arlTools(),
//     stopWhen: isStepCount(3),
//   });
//
// Every tool only reads: an agent's verified record and score on Base, the staked validators, a
// job on the ARL escrow, a validator verdict, a task or an evidence package. None of them sends a
// transaction or needs a key or an API key. They are the actions of arl-agentkit (and the MCP
// server's tools), so the answers are the same everywhere ARL is used. No zod is needed.

import { tool, type Tool } from "ai";
import { createPublicClient, http } from "viem";
import { base } from "viem/chains";

import {
  arlActions,
  type ArlAction,
  type ArlActionOptions,
  type ArlWalletProvider,
} from "../../agentkit/src/index.ts";
import { jsonZod, toSchema } from "./schema.ts";

export interface ArlToolsOptions extends Pick<ArlActionOptions, "deployments" | "api" | "fetch"> {
  /** Base Mainnet RPC the job and task tools read; the public Base endpoint by default. */
  rpcUrl?: string;
  /** A viem public client for Base Mainnet, instead of rpcUrl. */
  publicClient?: unknown;
}

/** The tool names, as the model sees them. */
export const ARL_TOOL_NAMES = {
  arl_get_agent: "arlGetAgent",
  arl_get_agent_score: "arlGetAgentScore",
  arl_list_validators: "arlListValidators",
  arl_check_verdict: "arlCheckVerdict",
  arl_get_job: "arlGetJob",
  arl_check_task: "arlCheckTask",
  arl_list_policies: "arlListPolicies",
  arl_check_evidence: "arlCheckEvidence",
} as const;

export type ArlToolName = (typeof ARL_TOOL_NAMES)[keyof typeof ARL_TOOL_NAMES];

/** A wallet provider that only lends its public client: these tools never send anything. */
function readOnlyProvider(client: unknown): ArlWalletProvider {
  const refuse = (): never => {
    throw new Error("arl-ai-sdk tools only read; nothing is signed or sent");
  };
  return {
    getAddress: refuse,
    sendTransaction: refuse,
    waitForTransactionReceipt: refuse,
    getPublicClient: () => client,
  };
}

function asTool(action: ArlAction, provider: ArlWalletProvider): Tool {
  return tool({
    description: action.description,
    inputSchema: toSchema(action.schema),
    execute: async (input: Record<string, unknown>) =>
      JSON.parse(await action.invoke(provider, input)) as unknown,
  });
}

/** All ARL read tools, keyed by the names in ARL_TOOL_NAMES. */
export function arlTools(opts: ArlToolsOptions = {}): Record<ArlToolName, Tool> {
  const client =
    opts.publicClient ??
    createPublicClient({ chain: base, transport: http(opts.rpcUrl ?? "https://mainnet.base.org") });
  const provider = readOnlyProvider(client);
  const out: Partial<Record<ArlToolName, Tool>> = {};
  for (const action of arlActions(jsonZod, opts)) {
    const name = (ARL_TOOL_NAMES as Record<string, ArlToolName | undefined>)[action.name];
    if (name) out[name] = asTool(action, provider);
  }
  return out as Record<ArlToolName, Tool>;
}

/** Look up an ERC-8004 agent's verified record on ARL before hiring or paying it. */
export function arlGetAgent(opts: ArlToolsOptions = {}): Tool {
  return arlTools(opts).arlGetAgent;
}

/** Read an agent's ARL score from verified outcomes only. */
export function arlGetAgentScore(opts: ArlToolsOptions = {}): Tool {
  return arlTools(opts).arlGetAgentScore;
}

/** Decide whether enough staked validators approved a deliverable. */
export function arlCheckVerdict(opts: ArlToolsOptions = {}): Tool {
  return arlTools(opts).arlCheckVerdict;
}
