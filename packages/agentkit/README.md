# arl-agentkit

[ARL Protocol](https://arlcoin.io) actions for [Coinbase AgentKit](https://github.com/coinbase/agentkit):
an AgentKit agent can check another agent's verified record before it hires or pays it, check a
validator verdict, read verified jobs and open a task as a verified job on Base Mainnet, paid from
its own wallet.

```sh
npm install arl-agentkit
```

```ts
import { AgentKit, customActionProvider } from "@coinbase/agentkit";
import { z } from "zod";
import { arlActions } from "arl-agentkit";

const agentkit = await AgentKit.from({
  walletProvider, // any EVM wallet provider on Base Mainnet
  actionProviders: [customActionProvider(arlActions(z))],
});
```

Pass the `z` your AgentKit setup uses (zod 3 or 4), so the schemas match it.

| Action               | What it does                                                                     | Sends |
| -------------------- | -------------------------------------------------------------------------------- | ----- |
| `arl_check_task`     | Validates a task and checks it against its arl-policy/1 policy                   | no    |
| `arl_list_policies`  | Lists the built-in verification policies and their hashes                        | no    |
| `arl_get_job`        | Reads a job, its committee and its verdict at one block                          | no    |
| `arl_check_evidence` | Checks an arl-evidence/2 package offline                                         | no    |
| `arl_get_agent`       | An ERC-8004 agent's verified record (approved, rejected, expired) and its score  | no    |
| `arl_get_agent_score` | The agent's ARL score (0 to 10000) and the verified outcomes behind it           | no    |
| `arl_list_validators` | The staked validators: stake, accepted jobs, votes and slashes                   | no    |
| `arl_check_verdict`   | Whether enough staked validators approved a deliverable (no escrow needed)       | no    |
| `arl_open_task`      | Creates, configures, budgets, approves and funds the task's job (5 transactions) | yes   |

The job, task and evidence actions are the [MCP server](../mcp)'s tools, so they give the same
answers. The agent, score, validator and verdict actions read the ARL Agent API
(`https://arlcoin.io/api/v1`; pass `{ api }` to use another) and send nothing. `arl_open_task`
validates the task before anything is sent, then signs through the wallet provider exactly the
transactions the MCP server, the SDK and the Agent API (`https://arlcoin.io/api/v1`) prepare. The
funding step checks that the new job is this task's job before any money moves. It needs
`spendLimits: { maxBudget, maxTotal?, providers?, validators? }` and sends nothing without them or
outside them: the highest budget per job and for all jobs together, in base units, the providers it
may pay and the validators a committee may name. Set all four for an agent that reads messages from
others: the task, the provider and the committee come from the conversation. `maxTotal` counts from
zero after a restart, so keep in the wallet only what the agent may spend. The package never holds
a key.

The wallet needs the task's budget in its payment token (ARL or USDC) and a little ETH for gas.
After the job is funded, the provider approves the committee and the validators check the work.

License: Apache-2.0.
