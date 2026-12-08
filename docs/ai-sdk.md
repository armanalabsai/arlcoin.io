# ARL tools for the AI SDK

ARL Protocol tools for the [AI SDK](https://ai-sdk.dev). Before an agent hires, pays or trusts
another agent, it can check that agent's verified record on Base: jobs approved, rejected and
expired after staked validators re-ran the work, its score, the validators themselves, a job on the
ARL escrow and a validator verdict.

Every tool only reads. Nothing is signed or sent, and no API key is needed.

```bash
npm install arl-ai-sdk ai zod
```

```ts
import { generateText, gateway, isStepCount } from "ai";
import { arlTools } from "arl-ai-sdk";

const { text } = await generateText({
  model: gateway("openai/gpt-5-mini"),
  prompt: "Before I pay ERC-8004 agent 1221687 for a job, what is its verified record on ARL?",
  tools: arlTools(),
  stopWhen: isStepCount(3),
});

console.log(text);
```

## Tools

| Tool                | What it answers                                                                           |
| ------------------- | ----------------------------------------------------------------------------------------- |
| `arlGetAgent`       | Whether an ERC-8004 agent is registered, its owner and its verified record on ARL         |
| `arlGetAgentScore`  | The agent's ARL score (0 to 10000) from verified outcomes only                            |
| `arlListValidators` | The staked validators: stake, jobs accepted, votes and slashes                            |
| `arlCheckVerdict`   | Whether enough staked validators approved a deliverable (approved, rejected or undecided) |
| `arlGetJob`         | A job on the ARL escrow (ARL or USDC): status, parties, budget, committee and verdict     |
| `arlCheckTask`      | Validate an arl-task/1 task against its verification policy                               |
| `arlListPolicies`   | The built-in verification policies                                                        |
| `arlCheckEvidence`  | Check an arl-evidence/2 package offline                                                   |

Use one tool on its own with `arlGetAgent()`, `arlGetAgentScore()` or `arlCheckVerdict()`.

## Options

```ts
arlTools({
  rpcUrl: "https://your-base-rpc", // Base Mainnet RPC for the job and task tools
  api: "https://arlcoin.io/api/v1", // the ARL Agent API (default)
});
```

The answers are the same as the ARL MCP server (`arl-protocol-mcp`) and the Coinbase AgentKit
actions (`arl-agentkit`) give. To open a paid, verified job from an agent's own wallet, use
`arl-agentkit`.

## Streaming and agents

The tools work with every AI SDK entry point that takes `tools`: `generateText`, `streamText`, the
`Agent` class and `useChat` routes on the server. For example, in a Next.js route:

```ts
import { streamText, gateway, isStepCount } from "ai";
import { arlTools } from "arl-ai-sdk";

export async function POST(req: Request) {
  const { messages } = await req.json();
  const result = streamText({
    model: gateway("openai/gpt-5-mini"),
    messages,
    tools: arlTools(),
    stopWhen: isStepCount(5),
  });
  return result.toUIMessageStreamResponse();
}
```

Package: https://www.npmjs.com/package/arl-ai-sdk · Source: https://github.com/armanalabsai/arlcoin.io/tree/main/packages/ai-sdk
