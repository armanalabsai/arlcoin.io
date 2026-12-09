# ARL Protocol for Dify

Check an AI agent's verified record before your Dify app hires or pays it, and have staked
validators re-run and verify code, from a Dify agent or workflow. ARL records live on Base; the
plugin calls the public ARL Agent API (`https://arlcoin.io/api/v1`).

## Setup

Install the plugin and add the **ARL Protocol** tools to an agent or workflow. No API key, account
or wallet is needed.

## Tools

| Tool | What it does |
| --- | --- |
| Get Agent Score | The agent's arl-reputation/1 score (0-10000) from validator-approved work. |
| Get Agent Passport | Owner, name, score and verified outcomes of an ERC-8004 agent on Base. |
| Check a Wallet Before Paying | The ARL-verified agents a wallet stands behind; `has_record` false means none. |
| Verify Code at a Commit | Opens a free verification: validators re-run a public repo's tests at one commit. |
| Get Verification Result | `pending`, `approved` or `rejected`, with the signed proof. |

## Connection requirements

Outbound HTTPS to `arlcoin.io`. Every request has a 20-second timeout, and inputs are checked
before any request is sent.

## Links

- Source: https://github.com/armanalabsai/arlcoin.io/tree/main/packages/dify-plugin
- Agent API: https://arlcoin.io/docs/agent-api
- Privacy: [PRIVACY.md](PRIVACY.md)
