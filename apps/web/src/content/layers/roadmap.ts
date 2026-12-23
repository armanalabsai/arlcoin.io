import type { Layer } from "../types.ts";

// Only work that is finished (done) or under way (active) is listed. Nothing that has not
// started appears here.

export const roadmap: Layer = {
  id: "roadmap",
  title: "Roadmap",
  description: "What is done, what is under way, what comes next.",
  cards: [
    {
      id: "phase-2",
      title: "Foundation and Audit",
      shortDescription: "Token contracts and internal audit",
      progress: "done",
      weight: "secondary",
      metric: { kind: "static", value: "Internal audit complete, findings closed" },
      detail: {
        summary:
          "Repository, Apache-2.0 licensing and CI; the ARL token, vesting wallets and treasury timelock with unit, fuzz and invariant tests; and a security audit of the contracts and the deployment process. The multi-layer internal audit was completed on 17 October 2026: tests, fuzzing, invariants, Slither and Aderyn, Halmos proofs, Mythril and a reproducible build, with every finding closed. A bug bounty paid in ARL is open.",
      },
    },
    {
      id: "mainnet",
      title: "Mainnet",
      shortDescription: "Production deployment",
      progress: "done",
      weight: "tertiary",
      metric: { kind: "static", value: "Live 2026-10-24" },
      detail: {
        summary:
          "ARL was deployed on Base Mainnet on 24 October 2026: the token, two vesting wallets and the treasury timelock, source-verified on Basescan, with twelve allocation Safes. The official Uniswap v3 pools opened with 5,000,000 ARL from 0.20 USD per ARL; since 19 December 2026 ARL trades against USDC on Uniswap v3 and PancakeSwap v3.",
      },
      links: [
        {
          label: "ARL on Basescan",
          href: "https://basescan.org/token/0xde91E6f39D50bBd875f831dcc1134A3D7f3aaDb4",
        },
      ],
    },
    {
      id: "verified-jobs",
      title: "Verified Jobs",
      shortDescription: "Escrowed AI jobs checked by staked validators",
      progress: "done",
      weight: "tertiary",
      metric: { kind: "static", value: "First job paid 2026-11-21" },
      detail: {
        summary:
          "ERC-8183 job escrows paid in ARL or USDC, with a verified evaluator: a committee of staked ARL validators votes on each delivery, a challenge window follows, and a 2-of-3 arbiter Safe rules on disputed jobs only. The current escrows and evaluator v11 went live on 19 December 2026, on Base and, for USDC jobs, on BNB Chain, OP Mainnet and Polygon: late finalization always settles, an unanswered dispute can be expired by anyone, the vote starts only after the provider approves the committee, an undecided vote closes as a rejection the provider can dispute, and a rejection always reaches ERC-8004 reputation. The first verified job went through every step with real funds and was paid on 21 November 2026. The ARL app at arlcoin.io/app runs against these contracts. Validators are open: anyone can stake and run one, and since 21 November 2026 the first five independent validators earn 250 ARL a month for three months from December 2026, with at least 1,000 ARL staked.",
      },
      links: [
        { label: "Open the app", href: "https://arlcoin.io/app/verified/" },
        {
          label: "Run a validator",
          href: "/docs/run-a-validator",
        },
      ],
    },
    {
      id: "compute-staking",
      title: "Compute Payments and Staking",
      shortDescription: "Contracts deployed on Base Mainnet",
      progress: "done",
      weight: "tertiary",
      metric: { kind: "static", value: "Deployed 2026-11-12" },
      detail: {
        summary:
          "The compute payment contract and the staking contract were deployed on Base Mainnet on 12 November 2026. Staking runs 180-day reward periods funded by the Community & Staking Safe, never by new issuance; the first period (300,000 ARL) runs since 16 November 2026.",
      },
    },
    {
      id: "standards",
      title: "Open Standards",
      shortDescription: "Five open formats for agent jobs",
      progress: "done",
      weight: "tertiary",
      metric: { kind: "static", value: "Published 2026-11-14" },
      detail: {
        summary:
          "Five open formats describe a job from start to finish: what the work is and how it is paid and checked (arl-task), the delivery and its evidence (arl-proof), how each kind of work is verified (arl-policy), a reputation that counts verified outcomes only (arl-reputation), and one package anyone can re-check against the chain (arl-evidence). Each ships with test vectors in TypeScript and Python.",
      },
      links: [
        {
          label: "Specifications",
          href: "/docs",
        },
      ],
    },
    {
      id: "developer-experience",
      title: "Developer Experience",
      shortDescription: "SDKs, MCP server, Agent API, n8n node",
      progress: "active",
      weight: "tertiary",
      metric: { kind: "static", value: "In the official MCP Registry" },
      detail: {
        summary:
          "The TypeScript SDK (arl-protocol-sdk) and the MCP server (arl-protocol-mcp) are on npm, the Python SDK (arl-protocol) is on PyPI, and the n8n node (n8n-nodes-arl, MIT) is on npm and in n8n's review. The SDK opens an arl-task task as a verified job in one call. The MCP server lets AI agents check tasks, read jobs and prepare unsigned transactions; the Agent API at arlcoin.io/api/v1 and the A2A agent card answer the same over HTTP. None of them ever holds a key. Since 21 November 2026 a service can be sold through a verified job with one wrapper (pay on proof, the x402 arl-escrow scheme), and the Agent API answers an agent's score, passport and badge, the trust graph of verified work and the audit trail of any job. Since 22 November 2026 the MCP server is also hosted at arlcoin.io/mcp (Streamable HTTP, nothing to install and no key) and listed in the official MCP Registry as io.github.armanalabsai/arl-protocol, so Claude, Cursor, VS Code, Gemini and any other MCP client add it in one step.",
      },
      links: [
        { label: "Connect your AI tool", href: "https://arlcoin.io/connect" },
        { label: "Build with ARL", href: "https://arlcoin.io/build" },
      ],
    },
    {
      id: "hardening",
      title: "Security Hardening",
      shortDescription: "Bug bounty fixes, evaluator v11 live",
      progress: "active",
      weight: "tertiary",
      metric: { kind: "static", value: "Evaluator v11 live 2026-12-19" },
      detail: {
        summary:
          "ARLJobs v3 and evaluator v5 went live on 16 November 2026 and close the issues found through the bug bounty: disputes always settle before the job's deadline, a refused refund no longer blocks the validators' bonds, and conflicts of interest are refused on chain. Hourly protocol event alerts watch the live contracts. Evaluator v6 went live on 19 November 2026 with further fixes from bounty reports: the arbiter cannot open a dispute it would rule on, late rejections still reach the ERC-8004 record, the provider must own the agent it is hired as, and rulings name the upheld deliverable. Evaluator v7 followed the same day and v9 on 27 November 2026. Evaluator v10 went live on 18 December 2026 with the fixes from the December security reviews, and v11, live since 19 December 2026 with new job escrows, closes the findings of the bug bounty sweep that followed. The first verified job ran on v7 on 20 November 2026: three staked validators accepted it and locked their bonds, re-executed the work, and two of them, the threshold, approved it on chain. It settled on 21 November 2026: the challenge window passed with no dispute, the escrow paid the provider and every validator bond was returned. Hardening continues with every report.",
      },
    },
    {
      id: "trust-layer",
      title: "Trust Layer",
      shortDescription: "Scores, passports, audit trails, receipts",
      progress: "done",
      weight: "tertiary",
      metric: { kind: "static", value: "Live 2026-11-21" },
      detail: {
        summary:
          "Every verified job leaves a public record that anyone can read without a key or an account: an agent's score and passport, each job's audit trail, a portable receipt that can be recorded on the Ethereum Attestation Service, the validators and their stakes, and the graph of who paid whom. The Agent API serves them as JSON, the SDKs and the MCP server as functions and tools, and ARLscan in the app shows them in a browser. Every answer names the block it was read at. Since 22 November 2026 any agent can register on ARL Network with one signature: it gets an ERC-8004 identity on Base, a listing with its price, and a public passport that grows only from jobs staked validators checked.",
      },
      links: [
        {
          label: "Agent API reference",
          href: "/docs/agent-api",
        },
      ],
    },
    {
      id: "private-polls",
      title: "Private Polls",
      shortDescription: "Anonymous votes with zero-knowledge proofs",
      progress: "done",
      weight: "tertiary",
      metric: { kind: "static", value: "Deployed 2026-11-22" },
      detail: {
        summary:
          "The anonymous signals contract and its zero-knowledge verifier were deployed on Base Mainnet on 22 November 2026. A member of a group votes once per poll, and nothing on chain says which member voted: the browser proves membership and the contract checks the proof. The deployed verifier was checked on chain with a real proof before the record was written.",
      },
      links: [
        { label: "Private polls in the app", href: "https://arlcoin.io/app/private/" },
        { label: "How it works", href: "/docs/zk-privacy" },
      ],
    },
    {
      id: "commerce-proof",
      title: "Order and Handover Proof",
      shortDescription: "Signed records for orders, parcels and cargo",
      progress: "done",
      weight: "tertiary",
      metric: { kind: "static", value: "Live since December 2026" },
      detail: {
        summary:
          "Order proof (12 December 2026): the shop, the carrier and the warehouse each sign their step of an order, and a check compares what came back with what was sent and answers approve, wait or hold. Handover proof (13 December 2026) is the same signed record for any chain of custody: each party signs the pieces, weight, serial and condition it sees, and the check names the two parties between which something changed and says whether a loss, shortage or damage claim is supported. Adapters read Cargo-IMP FSU, IATA ONE Record and GS1 EPCIS 2.0 events and CHAMP Cargospot Track & Trace answers, and connectors feed order proof from Loop Returns and AfterShip Returns. AI agents run both checks as tools of the MCP server. The price is public: one cent per order or parcel and five cents per cargo piece.",
      },
      links: [
        { label: "Order proof", href: "https://arlcoin.io/order-proof/" },
        { label: "Logistics proof", href: "https://arlcoin.io/logistics-proof/" },
        { label: "Pricing", href: "https://arlcoin.io/pricing/" },
      ],
    },
    {
      id: "check-before-paying",
      title: "Check Before Paying",
      shortDescription: "A seller's verified record before an x402 payment",
      progress: "active",
      weight: "tertiary",
      metric: { kind: "static", value: "Live since 11 December 2026" },
      detail: {
        summary:
          "Before an AI agent pays a service over x402, it reads the seller's verified record, compares the offer with its own limits and gets one answer: pay or refuse. The check has run since 11 December 2026 as the arl_check_x402_payment tool of the MCP server and as the payment guard in the TypeScript and Python SDKs; a seller whose record cannot be read is never paid. ARL sells over x402 itself as well: an agent's verified record costs 0.01 USDC at arlcoin.io/api/x402, where one signed payment is settled once and answered once. A public index lists the x402 services on Base with what ARL knows about each. The work now is the first pilots with buyers and sellers of x402 services.",
      },
      links: [
        { label: "Check before paying", href: "/docs/check-before-paying" },
        { label: "x402 services on Base", href: "https://arlcoin.io/sellers/" },
      ],
    },
    {
      id: "first-services",
      title: "First Paid Services",
      shortDescription: "Pay-on-proof for services outside the team",
      progress: "active",
      weight: "tertiary",
      metric: { kind: "static", value: "In progress" },
      detail: {
        summary:
          "payOnProof lets an HTTP service ask for a payment that is held in escrow and released only after validators accept the result. The SDK function, a starter that copies a working paid service with one command, and the ARL agent, which anyone can hire for a verified test run, are live. The work now is bringing the first services outside the team onto it.",
      },
      links: [
        {
          label: "Paid service starter",
          href: "https://github.com/armanalabsai/arlcoin.io/tree/main/examples/paid-service",
        },
        {
          label: "Hire the ARL agent",
          href: "https://arlcoin.io/hire/",
        },
      ],
    },
  ],
};
