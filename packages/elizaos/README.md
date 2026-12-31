# ARL plugin for ElizaOS

[ARL Protocol](https://arlcoin.io) plugin for [ElizaOS](https://github.com/elizaOS/eliza): an
ElizaOS agent can check another agent's verified record before it hires or pays it, check a
validator verdict, read verified jobs and open a task as a verified job on Base Mainnet, paid from
its own wallet. The payment is released only after staked validators have checked the work.

```sh
npm install plugin-arl
```

```ts
import arlPlugin from "plugin-arl";

export const character = {
  name: "MyAgent",
  plugins: [arlPlugin],
};
```

That is the whole setup for the read actions: they need no key and send nothing.

The published package is [`plugin-arl`](https://www.npmjs.com/package/plugin-arl)
([source](https://github.com/armanalabsai/plugin-arl)). It carries these actions, with the score and
the verdict under their earlier names `GET_ARL_AGENT_SCORE` and `CHECK_ARL_VERDICT`. This folder is
the same adapter inside the monorepo, tested with the rest of the protocol code.

| Action                | What it does                                                                     | Sends |
| --------------------- | -------------------------------------------------------------------------------- | ----- |
| `ARL_CHECK_TASK`      | Validates a task and checks it against its arl-policy/1 policy                   | no    |
| `ARL_LIST_POLICIES`   | Lists the built-in verification policies and their hashes                        | no    |
| `ARL_GET_JOB`         | Reads a job, its committee and its verdict at one block                          | no    |
| `ARL_CHECK_EVIDENCE`  | Checks an arl-evidence/2 package offline                                         | no    |
| `ARL_GET_AGENT`       | An ERC-8004 agent's verified record (approved, rejected, expired) and its score  | no    |
| `ARL_GET_AGENT_SCORE` | The agent's ARL score (0 to 10000) and the verified outcomes behind it           | no    |
| `ARL_LIST_VALIDATORS` | The staked validators: stake, accepted jobs, votes and slashes                   | no    |
| `ARL_CHECK_VERDICT`   | Whether enough staked validators approved a deliverable (no escrow needed)       | no    |
| `ARL_OPEN_TASK`       | Creates, configures, budgets, approves and funds the task's job (5 transactions) | yes   |

Each action declares its parameters, so ElizaOS 2 extracts them from the conversation. On a
runtime that passes none, the action reads them from the message: a JSON object, or the number
and token named in a plain sentence ("What is the status of ARL job 5?").

## Settings

| Setting           | Used for                                                      | Default                    |
| ----------------- | ------------------------------------------------------------- | -------------------------- |
| `ARL_RPC_URL`     | The Base Mainnet RPC the job actions read                     | `https://mainnet.base.org` |
| `ARL_ALLOW_SPEND` | Set to `true` to offer `ARL_OPEN_TASK`                        | off                        |
| `EVM_PRIVATE_KEY` | The agent's own wallet, used only by `ARL_OPEN_TASK` to sign  | none                       |
| `ARL_MAX_BUDGET`  | Highest budget of one job, in token base units; required to open a job | none (opening refused) |
| `ARL_MAX_BUDGET_TOKEN` | The token `ARL_MAX_BUDGET` counts in, `ARL` or `USDC`; a task paid in the other token is refused | `ARL` |
| `ARL_MAX_TOTAL` | Highest sum of all job budgets until the agent restarts, in the same units | none |
| `ARL_ALLOWED_VALIDATORS` | Optional comma-separated list of validators a committee may name | any staked validator |
| `ARL_ALLOWED_PROVIDERS` | Optional comma-separated list of providers the agent may pay | any provider            |

`ARL_OPEN_TASK` is not offered to the agent until its operator sets `ARL_ALLOW_SPEND=true`, and it
sends nothing above `ARL_MAX_BUDGET` or to a provider outside `ARL_ALLOWED_PROVIDERS`. Set `ARL_MAX_TOTAL`, `ARL_ALLOWED_PROVIDERS` and
`ARL_ALLOWED_VALIDATORS` for an agent that reads messages from others: the task, the provider and
the committee come from the conversation. It
validates the task before anything is sent, then signs exactly the transactions the
[MCP server](../mcp), the SDK and the Agent API (`https://arlcoin.io/api/v1`) prepare; the funding
step checks that the new job is this task's job before any money moves. The wallet needs the
task's budget in its payment token (ARL or USDC) and a little ETH for gas. The package stores no
key and reads `EVM_PRIVATE_KEY` only when a transaction is signed.

`createArlPlugin({ api, deployments, wallet })` builds the plugin with another Agent API, other
deployments or your own wallet provider.

The actions are the [AgentKit actions](../agentkit), which are the MCP server's tools, so every
integration gives the same answers.
