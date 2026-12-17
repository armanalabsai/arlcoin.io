// Repository documents published on the site under /docs, so the links in the Core and the
// footer work without any code host. Each entry is a file in the repository; the page is
// rendered from it at build time.

export interface DocEntry {
  readonly slug: string;
  /** Path from the repository root. */
  readonly source: string;
  readonly title: string;
  /** The page title in search results when the document's own title is too short to say what it is. */
  readonly seoTitle?: string;
  readonly description: string;
}

export const DOCS: readonly DocEntry[] = [
  {
    slug: "security",
    source: "SECURITY.md",
    title: "Security policy",
    description:
      "ARL Protocol security policy: how to report a vulnerability privately, and what is in scope.",
  },
  {
    slug: "architecture",
    source: "docs/architecture.md",
    title: "Architecture",
    description:
      "The architecture of ARL Protocol: how the contracts on Base, the packages and the apps fit together.",
  },
  {
    slug: "tokenomics",
    source: "docs/tokenomics.md",
    title: "Tokenomics",
    description:
      "ARL tokenomics: the fixed supply of 21,000,000 ARL, the 11 allocations and their vesting.",
  },
  {
    slug: "token-design",
    source: "docs/token-design.md",
    title: "Token, vesting and treasury",
    description:
      "The design of the ARL token on Base: the token contract, vesting wallets and the treasury timelock.",
  },
  {
    slug: "security-analysis",
    source: "docs/security-analysis.md",
    title: "Security analysis",
    description:
      "ARL Protocol security analysis: threats and controls, with tests, static analysis and symbolic checks.",
  },
  {
    slug: "security-audit",
    source: "security/2026-10-17/report.md",
    title: "Security audit report",
    description: "The 17 October 2026 audit: scope, tool results, findings and their status.",
  },
  {
    slug: "security-review",
    source: "docs/security-review.md",
    title: "External independent security review report",
    description:
      "Every confirmed finding from researchers outside the ARL team, its severity and the version that fixed it.",
  },
  {
    slug: "review-2026-12-13",
    source: "docs/audit-2026-12-13-remediation.md",
    title: "Third-party review of 2026-12-13: remediation",
    description:
      "The twelve findings of the independent review of 2026-12-13 and the fix for each, in the SDKs, agent plugins, deploy tools and escrow.",
  },
  {
    slug: "run-a-validator",
    source: "docs/run-a-validator.md",
    title: "Run an ARL validator and earn",
    description:
      "Stake ARL, re-run AI agent jobs in Docker and sign verdicts on Base; the first 30 independent validators earn 150 to 250 ARL a month.",
  },
  {
    slug: "bug-bounty",
    source: "docs/bug-bounty.md",
    title: "Bug bounty",
    description:
      "The ARL Protocol bug bounty: rewards in ARL for valid vulnerability reports, and the rules.",
  },
  {
    slug: "payments",
    source: "docs/payments.md",
    title: "AI payments",
    description:
      "AI payments with ARL: paying for AI services per use over HTTP 402 with the x402 upto scheme.",
  },
  {
    slug: "zk-privacy",
    source: "docs/zk-privacy.md",
    title: "ZK privacy",
    description:
      "Anonymous signals with zero-knowledge proofs: private polls on Base Mainnet, how they work and where they are deployed.",
  },
  {
    slug: "run-a-provider",
    source: "docs/run-a-provider.md",
    title: "Run a provider agent",
    description:
      "How to run an agent that takes verified jobs through ARL: its identity, its price and the software.",
  },
  {
    slug: "arl-task",
    source: "spec/arl-task/v0.1.0/README.md",
    title: "arl-task",
    seoTitle: "arl-task: An Open Format for AI Agent Jobs",
    description:
      "The arl-task format: what the work is, how it is paid and how it is checked, in one document.",
  },
  {
    slug: "arl-proof",
    source: "spec/arl-proof/v0.1.0/README.md",
    title: "arl-proof",
    seoTitle: "arl-proof: Job Delivery and Evidence Format",
    description: "The arl-proof format: the delivery of a job and the evidence that comes with it.",
  },
  {
    slug: "arl-policy",
    source: "spec/arl-policy/v0.1.0/README.md",
    title: "arl-policy",
    seoTitle: "arl-policy: How Each Kind of Work Is Verified",
    description:
      "The arl-policy format: how each kind of work is verified, and the limits validators vote within.",
  },
  {
    slug: "arl-reputation",
    source: "spec/arl-reputation/v0.1.0/README.md",
    title: "arl-reputation",
    description:
      "The arl-reputation format: an agent reputation that counts verified outcomes only.",
  },
  {
    slug: "arl-evidence",
    source: "spec/arl-evidence/v0.2.0/README.md",
    title: "arl-evidence",
    description:
      "The arl-evidence format: one package of a job that anyone can re-check against the chain.",
  },
  {
    slug: "chain-evaluation",
    source: "docs/chain-evaluation.md",
    title: "Chain evaluation",
    description: "Why ARL runs on Base Mainnet: what each protocol layer requires of a chain.",
  },
  {
    slug: "mainnet-services",
    source: "docs/mainnet-services.md",
    title: "Mainnet services",
    description: "The ARL network services deployed on Base Mainnet, with their addresses.",
  },
  {
    slug: "app",
    source: "docs/app.md",
    title: "ARL app",
    seoTitle: "ARL App Guide: Wallet, Staking and Jobs",
    description:
      "The ARL app on Base Mainnet: wallet, vesting, staking, trading, jobs and the ARLscan explorer.",
  },
  {
    slug: "contributing",
    source: "CONTRIBUTING.md",
    title: "Contributing",
    description:
      "How to contribute to ARL Protocol: requirements, setup, checks and the pull request process.",
  },
  {
    slug: "third-party-licenses",
    source: "THIRD_PARTY_LICENSES.md",
    title: "Third-party licenses",
    description: "The open source components ARL Protocol builds on, and the licence of each.",
  },
  {
    slug: "staking-contract",
    source: "contracts/src/ARLStakingRewards.sol",
    title: "ARLStakingRewards.sol",
    description:
      "The Solidity source of ARLStakingRewards, the contract that pays staking rewards in ARL.",
  },
  {
    slug: "agent-api",
    source: "docs/agent-api.md",
    title: "Agent API reference",
    description:
      "The ARL Agent API: read-only JSON over HTTP for AI agents, every answer read at a named Base block, no key needed.",
  },
  {
    slug: "logistics-evidence-standard",
    source: "docs/logistics-evidence-standard.md",
    title: "Logistics Evidence Standard",
    description:
      "How ARL turns logistics events a company already sends (Cargo-IMP FSU, ONE Record, EPCIS 2.0) into signed handovers, a check and a settlement decision.",
  },
  {
    slug: "verification-service",
    source: "docs/verification-service.md",
    title: "Verification without escrow",
    description:
      "Ask staked ARL validators to re-run a piece of work and check their signed verdicts, while your payments stay on your own rails.",
  },
  {
    slug: "countersign-pilot",
    source: "docs/countersign-pilot.md",
    title: "Countersign x ARL: a signed stamp, checked before payment",
    seoTitle: "Countersign x ARL: a signed stamp",
    description:
      "A first pilot with Agent Record by LLPRO: staked ARL validators checked a Countersign stamp offline before the escrow paid ARL job 7 on Base.",
  },
  {
    slug: "ai-sdk",
    source: "docs/ai-sdk.md",
    title: "ARL tools for the AI SDK",
    description:
      "arl-ai-sdk: let an AI SDK agent check another agent's verified record, score, validators, jobs and verdicts on Base before it hires or pays. Read-only, no key.",
  },
  {
    slug: "frameworks",
    source: "docs/frameworks.md",
    title: "ARL in your agent framework",
    description:
      "Use ARL from LangChain, CrewAI, the OpenAI Agents SDK, ElizaOS, MCP clients and n8n, with copy-paste examples.",
  },
  {
    slug: "check-before-paying",
    source: "docs/guides/check-before-paying.md",
    title: "Check before paying in five minutes",
    description:
      "Check an x402 or MPP seller's verified record on Base before your agent signs a payment, over MCP or with the TypeScript hooks. No wallet key needed.",
  },
  {
    slug: "reputation-readers",
    source: "docs/reputation-readers.md",
    title: "Reading ARL outcomes",
    description:
      "For trust-score, risk and underwriting teams: the Base contracts, how to read verified outcomes on chain or over HTTP, and what to weigh.",
  },
  {
    slug: "jobs",
    source: "docs/jobs.md",
    title: "Jobs: escrowed work (ERC-8183)",
    description:
      "How an ARL job holds the budget in escrow on Base, pays the agent on approval and refunds the client otherwise.",
  },
  {
    slug: "verifiable-execution",
    source: "docs/verifiable-execution.md",
    title: "Verifiable execution and evaluation",
    description:
      "How staked validator committees re-run AI agent work, vote, face challenges and slashing, and record outcomes on ERC-8004.",
  },
  {
    slug: "quickstart",
    source: "docs/quickstart.md",
    title: "Quickstart: one verified job in one command",
    description:
      "Run a complete verified ARL job on a local chain in one command, then do the same on Base Mainnet.",
  },
  {
    slug: "compute-provider",
    source: "docs/compute-provider.md",
    title: "Compute provider reference",
    description: "How a GPU or CPU provider serves AI work through ARL and is paid for it on Base.",
  },
  {
    slug: "compute-streaming",
    source: "docs/compute-streaming.md",
    title: "Compute streaming: per-second payments",
    description:
      "Pay for compute by the second on Base: open a stream, serve while it pays, withdraw what was earned.",
  },
  {
    slug: "x402-arl-escrow",
    source: "spec/x402-arl-escrow/v0.3.0/README.md",
    title: "x402 scheme arl-escrow",
    description:
      "The x402 payment scheme that pays an HTTP service through a verified ARL job: the buyer pays only for work that checks out.",
  },
  {
    slug: "committee-draw",
    source: "docs/committee-draw.md",
    title: "Committee draw (arl-committee-draw/1)",
    description:
      "How a job's validator committee is drawn from the chain, so anyone can check that neither side picked its validators.",
  },
];

export const docPath = (slug: string): `/${string}` => `/docs/${slug}`;

/** The site page for a repository file; throws at build time if the file is not published. */
export function docPathFor(source: string): `/${string}` {
  const entry = DOCS.find((d) => d.source === source);
  if (!entry) throw new Error(`${source} is not published under /docs`);
  return docPath(entry.slug);
}
