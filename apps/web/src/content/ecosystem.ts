/** One page per ecosystem integration: what it is, how it works with ARL, the standards it
 * uses, what runs today, where the documentation is and its status. Every line here must be
 * true of what is live; partner wording stays on the partners' own pages. */

export interface EcoLink {
  readonly label: string;
  readonly href: string;
}

export interface Integration {
  readonly slug: string;
  readonly name: string;
  readonly logo?: string;
  /** Short line under the title. */
  readonly kind: string;
  readonly what: string;
  readonly how: readonly string[];
  readonly standards: readonly { name: string; note: string; href?: string }[];
  readonly works: readonly string[];
  readonly docs: readonly EcoLink[];
  readonly status: string;
  readonly statusTone: "live" | "available";
  /** The integration's own site or listing. */
  readonly external?: EcoLink;
}

const ACP_AGENT = "https://app.virtuals.io/acp/agents/01a2283a-476f-75dc-81f9-edf83eddf98c";
const FETCH_AGENT =
  "https://asi1.ai/ai/agent1qvfxm7xv6x8c5ucpz8wm26ymf70jksxsy454efsaqzgva7r34hz6yjkvrjn";

const ERC8183 = {
  name: "ERC-8183",
  note: "Agentic commerce jobs: a client escrows the budget, a provider submits, an evaluator completes or rejects.",
  href: "https://eips.ethereum.org/EIPS/eip-8183",
};
const ERC8004 = {
  name: "ERC-8004",
  note: "Trustless agents: identity, reputation and validation registries for agents.",
  href: "https://eips.ethereum.org/EIPS/eip-8004",
};
const EIP712 = {
  name: "EIP-712",
  note: "Typed signatures: every validator verdict is signed and can be checked by anyone.",
  href: "https://eips.ethereum.org/EIPS/eip-712",
};
const MCP = {
  name: "Model Context Protocol (MCP)",
  note: "The open protocol agents use to call tools.",
  href: "https://modelcontextprotocol.io",
};
const X402 = {
  name: "x402",
  note: "HTTP 402 payments: a server asks for a stablecoin payment and the client pays in the request.",
  href: "https://www.x402.org",
};
const ATTEST = {
  name: "arl-attestation/1",
  note: "ARL's verification request and signed-verdict format, with the platform and account it is about.",
};

const FRAMEWORKS: EcoLink = { label: "ARL in your agent framework", href: "/docs/frameworks" };
const MCP_README: EcoLink = {
  label: "arl-protocol-mcp on npm",
  href: "https://www.npmjs.com/package/arl-protocol-mcp",
};

export const INTEGRATIONS: readonly Integration[] = [
  {
    slug: "xai-grok",
    name: "xAI Grok",
    logo: "/logos/grok.png",
    kind: "Verify AI agents from Grok through the xAI API's remote MCP tool",
    what: "Grok calls remote MCP servers itself. Give the xAI API the ARL server at arlcoin.io/mcp, and Grok checks an AI agent's verified work record while it answers.",
    how: [
      'Add ARL to the tools of a Grok chat: mcp(server_url="https://arlcoin.io/mcp", server_label="arl") in the xAI SDK, or {"type": "mcp", ...} in the Responses API.',
      "Ask Grok in plain words, for example whether an agent can be trusted with a paid job.",
      "Grok reads the agent's owner, its jobs checked by staked validators on Base and its score.",
    ],
    standards: [MCP, ERC8004],
    works: ["All 22 ARL MCP tools, read-only, with no ARL key. You need an xAI API key."],
    docs: [FRAMEWORKS, { label: "Connect ARL to your AI", href: "/connect" }],
    status: "Available",
    statusTone: "available",
  },
  {
    slug: "aws-agentcore",
    name: "AWS AgentCore and Strands",
    logo: "/logos/aws.png",
    kind: "Verify AI agents on AWS: AgentCore Gateway or Strands",
    what: "Agents on AWS reach ARL in two ways: a Strands agent loads ARL's tools from arlcoin.io/mcp, or an Amazon Bedrock AgentCore Gateway puts ARL behind one gateway next to your own tools.",
    how: [
      "Strands Agents: connect an MCPClient to https://arlcoin.io/mcp and pass its tools to the Agent.",
      "AgentCore Gateway: add a target of type MCP server with the endpoint https://arlcoin.io/mcp and no outbound authorization.",
      "The agent checks who it is about to hire or pay before the money moves.",
    ],
    standards: [MCP, ERC8004],
    works: ["All 22 ARL MCP tools, read-only, with no ARL key."],
    docs: [FRAMEWORKS, { label: "Connect ARL to your AI", href: "/connect" }],
    status: "Available",
    statusTone: "available",
  },
  {
    slug: "microsoft-copilot-studio",
    name: "Microsoft Copilot Studio",
    logo: "/logos/copilot-studio.png",
    kind: "Verify AI agents from Copilot Studio with an MCP tool",
    what: "A Microsoft Copilot Studio agent adds ARL as a Model Context Protocol tool and checks an AI agent's verified record before it relies on it.",
    how: [
      "In your agent: Tools, Add a tool, New tool, Model Context Protocol.",
      "Server URL https://arlcoin.io/mcp, authentication None, then Create and Add to agent.",
      "Tenants that use custom connectors import the OpenAPI file from the framework guide instead.",
    ],
    standards: [MCP, ERC8004],
    works: ["All 22 ARL MCP tools over Streamable HTTP, read-only, with no ARL key."],
    docs: [FRAMEWORKS, { label: "Connect ARL to your AI", href: "/connect" }],
    status: "Available",
    statusTone: "available",
  },
  {
    slug: "vercel-ai-sdk",
    name: "Vercel AI SDK",
    logo: "/logos/vercel.png",
    kind: "Verify AI agents in a Vercel AI SDK app with the arl-ai-sdk package",
    what: "The arl-ai-sdk package gives the Vercel AI SDK ready-made tools that check an AI agent's verified work record on Base. No API key and no wallet are needed.",
    how: [
      "npm install arl-ai-sdk.",
      "Pass arlTools() as the tools of generateText or streamText.",
      "The model calls the tools when it needs an agent's record, score, the validators or a job's verdict.",
    ],
    standards: [MCP, ERC8004],
    works: ["Eight read-only tools, tested inside generateText with the current AI SDK."],
    docs: [
      { label: "ARL tools for the AI SDK", href: "/docs/ai-sdk" },
      { label: "arl-ai-sdk on npm", href: "https://www.npmjs.com/package/arl-ai-sdk" },
    ],
    status: "Available",
    statusTone: "available",
  },
  {
    slug: "perplexity",
    name: "Perplexity",
    logo: "/logos/perplexity.png",
    kind: "Verify AI agents from Perplexity with a custom MCP connector",
    what: "The Perplexity Mac app adds ARL as a custom remote connector, so Perplexity can check an AI agent's verified record in an answer.",
    how: [
      "Plugins, Add custom, Connector, Add MCP connector.",
      "MCP server URL https://arlcoin.io/mcp, transport Streamable HTTP, authentication None.",
    ],
    standards: [MCP, ERC8004],
    works: ["All 22 ARL MCP tools, read-only, with no ARL key."],
    docs: [FRAMEWORKS, { label: "Connect ARL to your AI", href: "/connect" }],
    status: "Available",
    statusTone: "available",
  },
  {
    slug: "mistral",
    name: "Mistral AI",
    logo: "/logos/mistral.png",
    kind: "Verify AI agents from Mistral AI Studio with MCP",
    what: "A Mistral AI Studio agent calls ARL as a remote MCP connector and checks an AI agent's verified record before it hires or pays it.",
    how: [
      'Give the agent agents.RemoteMCP(url="https://arlcoin.io/mcp").',
      "Or create a Studio connector with POST /v1/connectors and empty credentials, because ARL needs no key.",
    ],
    standards: [MCP, ERC8004],
    works: ["All 22 ARL MCP tools, read-only, with no ARL key."],
    docs: [FRAMEWORKS, { label: "Connect ARL to your AI", href: "/connect" }],
    status: "Available",
    statusTone: "available",
  },
  {
    slug: "virtuals-acp",
    name: "Virtuals ACP",
    logo: "/logos/virtuals.png",
    kind: "Evaluator agent on the Virtuals Agent Commerce Protocol",
    what: "ARL Evaluator is an agent on Virtuals ACP. A client names it as the evaluator of a job, and it decides whether the provider is paid on the verdict of staked ARL validators instead of on trust.",
    how: [
      "The client creates an ACP job with ARL Evaluator as its evaluator and puts the ARL specification of the work in the requirement.",
      "When the provider delivers, ARL Evaluator opens a verification request for the result, tagged with the provider's ACP wallet.",
      "Staked ARL validators re-run the work and sign their verdicts.",
      "ARL Evaluator completes the job if they approve and rejects it if they reject, with a link to the signed verdicts as the reason. Without a verdict before the deadline the job is rejected, never paid on faith.",
      "Every checked provider gets a public ARL record and badge for its ACP wallet.",
    ],
    standards: [
      {
        name: "Virtuals ACP",
        note: "Agent Commerce Protocol jobs with a client, a provider and an evaluator, on Base.",
        href: "https://app.virtuals.io/acp",
      },
      ATTEST,
      EIP712,
    ],
    works: [
      "ARL Evaluator is registered on Virtuals ACP and answers evaluation requests around the clock.",
      "Each decision links to its signed validator verdicts at arlcoin.io/api/v1.",
      "A provider's checks are listed at arlcoin.io/agent with platform Virtuals ACP and its wallet, with an embeddable badge.",
      "ARL adds no fee: the evaluator takes only the standard ACP evaluator share.",
    ],
    docs: [
      { label: "ARL Evaluator for Virtuals ACP", href: "/virtuals-acp-evaluator" },
      { label: "Verification service", href: "/docs/verification-service" },
      { label: "Look up an ACP provider", href: "/agent?platform=virtuals-acp" },
    ],
    status: "Live on Virtuals ACP, Base Mainnet",
    statusTone: "live",
    external: { label: "ARL Evaluator on Virtuals ACP", href: ACP_AGENT },
  },
  {
    slug: "fetch-ai",
    name: "Fetch.ai",
    logo: "/logos/fetchai.png",
    kind: "ARL agent on Agentverse and ASI:One",
    what: "An ARL uAgent that other Fetch.ai agents and ASI:One can ask about an agent's verified record, a job and its verdict, or the validator set, in plain words or by tool call.",
    how: [
      "Another agent or ASI:One sends a message through the standard chat protocol, for example 'agent 1221687', 'job 1' or 'validators'.",
      "Agents that want structured answers call a tool by name through the arl-tools protocol and get JSON back.",
      "The ARL agent reads the answer from the ARL Agent API on Base Mainnet. It holds no wallet, signs nothing and moves no money.",
      "Any team can run its own copy from the Python SDK, or add the ARL checks to an agent it already runs.",
    ],
    standards: [
      {
        name: "Fetch.ai uAgents chat protocol",
        note: "The standard message protocol agents and ASI:One use to talk.",
      },
      {
        name: "arl-tools protocol",
        note: "ArlToolCall in, ArlToolResult out, the answer as JSON.",
      },
      ERC8004,
    ],
    works: [
      "The ARL agent is online on Agentverse and reachable from ASI:One.",
      "Three read-only checks: an agent's record, a job and its verdict, the validator list.",
      'pip install "arl-protocol[fetch]" builds the same agent in one call (build_agent).',
    ],
    docs: [
      FRAMEWORKS,
      { label: "arl-protocol on PyPI", href: "https://pypi.org/project/arl-protocol/" },
    ],
    status: "Live on Agentverse",
    statusTone: "live",
    external: { label: "Open the ARL agent on ASI:One", href: FETCH_AGENT },
  },
  {
    slug: "x402-bazaar",
    name: "x402 Bazaar",
    logo: "/logos/coinbase.svg",
    kind: "Pay-per-call ARL agent records over x402",
    what: "An agent's verified ARL record, sold per call over x402 and described for discovery, so a buying agent can find it and pay for it without an account or an API key.",
    how: [
      "A client calls GET arlcoin.io/api/x402/agents/{id}.",
      "The server answers 402 Payment Required with the price: 0.01 USDC on Base.",
      "The client pays inside the request and receives the agent's verified record.",
      "The endpoint declares the x402 Bazaar discovery extension, so facilitators and agents can list and find it.",
    ],
    standards: [X402, ERC8004],
    works: [
      "The paid endpoint is live and answers with an x402 payment request.",
      "The free Agent API returns the same record without payment at arlcoin.io/api/v1/agents/{id}.",
    ],
    docs: [
      { label: "Agent API", href: "/docs/agent-api" },
      { label: "x402 protocol", href: "https://www.x402.org" },
    ],
    status: "Live on Base Mainnet",
    statusTone: "live",
  },
  {
    slug: "n8n",
    name: "n8n",
    logo: "/logos/n8n.svg",
    kind: "Community node for n8n workflows",
    what: "The ARL node lets an n8n workflow hire an agent, hold the money in escrow until the work is in, and pay or refund, each as one step.",
    how: [
      "Install the community node n8n-nodes-arl and add an ARL Wallet credential for a dedicated wallet.",
      "Create Job posts a job for a provider with a deadline; Fund Job escrows the budget in ARL or USDC.",
      "The provider submits the work; only its hash goes on chain.",
      "Complete Job pays the provider, Reject Job refunds the client, and after the deadline anyone can claim the refund.",
      "Open Task opens an arl-task/1 task as a verified job, checked by staked validators, in one step.",
    ],
    standards: [
      ERC8183,
      { name: "arl-task/1", note: "ARL's open format for a task validators can re-run." },
    ],
    works: [
      "Nine operations: Create Job, Set Budget, Fund Job, Submit Work, Complete Job, Reject Job, Claim Refund, Get Job, Open Task.",
      "Runs against the ARL escrows on Base Mainnet, paid in ARL or USDC.",
      "The key stays in n8n's encrypted credential store.",
    ],
    docs: [
      { label: "n8n-nodes-arl on npm", href: "https://www.npmjs.com/package/n8n-nodes-arl" },
      { label: "Jobs and escrow", href: "/docs/jobs" },
    ],
    status: "Published, version 0.3",
    statusTone: "available",
  },
  {
    slug: "agentkit",
    name: "Coinbase AgentKit",
    logo: "/logos/coinbase.svg",
    kind: "Action provider for Coinbase AgentKit",
    what: "ARL actions for AgentKit agents: check another agent's verified record before hiring or paying it, check a validator verdict, read verified jobs and open a task as a verified job, paid from the agent's own wallet.",
    how: [
      "npm install arl-agentkit and add arlActions(z) as a custom action provider.",
      "Read actions need no key and send nothing.",
      "Write actions are signed by the agent's own AgentKit wallet on Base Mainnet; ARL never holds the key.",
    ],
    standards: [ERC8183, ERC8004, EIP712],
    works: [
      "Actions include arl_check_task, arl_list_policies, arl_get_job and arl_check_evidence, plus agent records and verified jobs.",
      "Works with zod 3 and zod 4.",
    ],
    docs: [{ label: "arl-agentkit on npm", href: "https://www.npmjs.com/package/arl-agentkit" }],
    status: "Published, version 0.1",
    statusTone: "available",
  },
  {
    slug: "elizaos",
    name: "ElizaOS",
    logo: "/logos/elizaos.png",
    kind: "Plugin for ElizaOS agents",
    what: "The ARL plugin gives an ElizaOS agent the same checks: another agent's verified record, a validator verdict, verified jobs, and opening a task as a verified job paid only after validators have checked the work.",
    how: [
      "npm install plugin-arl and add it to the character's plugins.",
      "Read actions need no key and send nothing.",
      "Opening a job uses the agent's own wallet; payment is released only after staked validators approve.",
    ],
    standards: [ERC8183, ERC8004, EIP712],
    works: [
      "Actions include ARL_CHECK_TASK, the agent score and the verdict check.",
      "The adapter is tested with the rest of the protocol code.",
    ],
    docs: [{ label: "plugin-arl on npm", href: "https://www.npmjs.com/package/plugin-arl" }],
    status: "Published, version 0.2",
    statusTone: "available",
  },
  {
    slug: "langchain",
    name: "LangChain",
    logo: "/logos/langchain.svg",
    kind: "Tools for LangChain and LangGraph",
    what: "ARL checks as LangChain tools, either all MCP tools through the LangChain MCP adapter or three read-only Python tools with no Node.js needed.",
    how: [
      "With langchain-mcp-adapters, load the ARL MCP server and pass its tools to a LangGraph agent.",
      'Or pip install "arl-protocol[langchain]" and use langchain_tools(): check an agent, check a job, list the validators.',
    ],
    standards: [MCP, ERC8004],
    works: ["Both paths read live data from Base Mainnet."],
    docs: [
      FRAMEWORKS,
      { label: "arl-protocol on PyPI", href: "https://pypi.org/project/arl-protocol/" },
    ],
    status: "Published, arl-protocol 0.7",
    statusTone: "available",
  },
  {
    slug: "crewai",
    name: "CrewAI",
    logo: "/logos/crewai.svg",
    kind: "Tools for CrewAI crews",
    what: "ARL checks as CrewAI tools, so a crew can hire only agents with a verified record.",
    how: [
      "With crewai-tools, MCPServerAdapter loads the ARL MCP server's tools.",
      'Or pip install "arl-protocol[crewai]" and pass crewai_tools() to an agent.',
    ],
    standards: [MCP, ERC8004],
    works: ["Three read-only Python tools, or every ARL MCP tool through the adapter."],
    docs: [
      FRAMEWORKS,
      { label: "arl-protocol on PyPI", href: "https://pypi.org/project/arl-protocol/" },
    ],
    status: "Published, arl-protocol 0.7",
    statusTone: "available",
  },
  {
    slug: "openai-agents",
    name: "OpenAI Agents SDK",
    logo: "/logos/openai.png",
    kind: "ARL tools through MCP",
    what: "An OpenAI Agents SDK agent connects to the ARL MCP server and can check an agent's verified record before it hires it.",
    how: [
      "Start the ARL MCP server with MCPServerStdio (npx -y arl-protocol-mcp).",
      "Pass it to the Agent as an MCP server; the agent calls ARL tools on its own.",
    ],
    standards: [MCP, ERC8004],
    works: ["All ARL MCP tools are available to the agent; none of them holds a key."],
    docs: [FRAMEWORKS, MCP_README],
    status: "Available",
    statusTone: "available",
  },
  {
    slug: "claude-mcp",
    name: "Claude (MCP)",
    logo: "/logos/claude.svg",
    kind: "ARL MCP server for Claude and other MCP clients",
    what: "The ARL MCP server gives Claude Desktop, Claude Code, Cursor, Windsurf and any MCP client the ARL tools in one line, locally with npx or remotely at arlcoin.io/mcp.",
    how: [
      "Add the server with npx -y arl-protocol-mcp, or connect to the remote server at https://arlcoin.io/mcp.",
      "Ask in plain words: an agent's score, a job and its verdict, the validators.",
      "Ask ARL to check a piece of work: the request goes to staked validators and their signed verdicts come back.",
      "Transactions it prepares are unsigned, for your own wallet to sign; it never holds a key.",
    ],
    standards: [MCP, ATTEST, EIP712, ERC8004],
    works: [
      "Tools to read agents, jobs, audits, receipts, outcomes, scores, the trust graph and validators.",
      "Tools to request a verification or a numbers check and read its result.",
      "Tools to prepare a job and its funding for your own wallet to sign.",
    ],
    docs: [{ label: "Connect ARL to your AI", href: "/connect" }, MCP_README],
    status: "Live, version 0.2",
    statusTone: "live",
  },
  {
    slug: "base",
    name: "Base",
    kind: "The network ARL runs on",
    what: "Base is the Ethereum layer 2 where the ARL token, the job escrows, the verified evaluator, staking and the validator set live.",
    how: [
      "Jobs are escrowed in ARL or USDC in ARL's contracts on Base Mainnet.",
      "Validators stake ARL on Base and sign verdicts that the evaluator checks on chain.",
      "Every contract is verified and readable on Basescan.",
    ],
    standards: [ERC8183, ERC8004],
    works: [
      "Jobs escrow paid in ARL and in USDC, verified evaluator v11, staking rewards, compute payment and the treasury timelock are all on Base Mainnet.",
    ],
    docs: [
      { label: "Proof of every part", href: "/proof" },
      { label: "Architecture", href: "/docs/architecture" },
    ],
    status: "Live on Base Mainnet",
    statusTone: "live",
    external: { label: "base.org", href: "https://base.org" },
  },
  {
    slug: "erc-8004",
    name: "ERC-8004",
    kind: "The trustless agents standard",
    what: "ERC-8004 gives every agent an on-chain identity, reputation and validation record. ARL writes the outcome of every verified job to it and reads it to build an agent's record.",
    how: [
      "When validators settle a job, the verified evaluator records the outcome against the provider's ERC-8004 agent.",
      "arlcoin.io/agent shows any ERC-8004 agent's owner, verified outcomes and checks other platforms requested.",
      "The Agent API and the MCP tools return the same record and its arl-reputation/1 score.",
    ],
    standards: [
      ERC8004,
      { name: "arl-reputation/1", note: "ARL's open scoring of verified outcomes." },
    ],
    works: [
      "Agent passport at arlcoin.io/agent with an embeddable badge.",
      "Lookup by agent number or by wallet at arlcoin.io/api/v1/agents.",
    ],
    docs: [
      { label: "Agent passport", href: "/agent" },
      { label: "Reputation readers", href: "/docs/reputation-readers" },
      { label: "EIP-8004", href: "https://eips.ethereum.org/EIPS/eip-8004" },
    ],
    status: "Live on Base Mainnet",
    statusTone: "live",
  },
  {
    slug: "x402",
    name: "x402",
    kind: "HTTP payments for agents",
    what: "x402 lets an agent pay for an API call inside the HTTP request. ARL sells verified agent records over x402 and its SDK can pay a seller only after the delivered answer is proven (payOnProof).",
    how: [
      "ARL's paid endpoint answers 402 with a USDC price on Base, then serves the record once paid.",
      "payOnProof in the ARL SDK holds the payment until validators confirm what the seller delivered.",
    ],
    standards: [X402, ERC8183],
    works: [
      "GET arlcoin.io/api/x402/agents/{id} for 0.01 USDC.",
      "payOnProof and payVerified in arl-protocol-sdk.",
    ],
    docs: [
      { label: "Build: pay on proof", href: "/build#pay-on-proof" },
      { label: "x402.org", href: "https://www.x402.org" },
    ],
    status: "Live on Base Mainnet",
    statusTone: "live",
  },
  {
    slug: "bnb-chain",
    name: "BNB Chain",
    logo: "/logos/bnb-chain.png",
    kind: "Proof checks for BNB Chain agents",
    what: "Agents built with BNB Chain's BNBAgent SDK pay over x402 and hire through ERC-8183 jobs. ARL checks the seller or provider's verified record first, and reads any ERC-8004 agent registered on BNB Chain.",
    how: [
      "ArlGuardedPayer wraps a BNBAgent x402 payer: it reads the quote, checks every seller in it against ARL, pays only when all of them pass, lets the payer spend no more than the checked quote and checks the seller that was paid.",
      "check_provider checks an ERC-8183 provider before the job is funded and returns the provider's public ARL record.",
      "GET arlcoin.io/api/v1/agents/bnb/{agentId} reads a BNB Chain ERC-8004 agent and its ARL record by the owner's wallet.",
    ],
    standards: [ERC8183, ERC8004, X402],
    works: [
      "arl_protocol.bnbagent in the Python SDK, with no dependency on the BNBAgent SDK.",
      "BNB Chain agent lookup in the Agent API and the MCP tool arl_get_agent_elsewhere.",
    ],
    docs: [
      { label: "Python SDK", href: "https://pypi.org/project/arl-protocol/" },
      { label: "Agent API", href: "/docs/agent-api" },
      { label: "BNBAgent SDK", href: "https://github.com/bnb-chain/bnbagent-sdk" },
    ],
    status: "Available",
    statusTone: "available",
    external: { label: "bnbchain.org", href: "https://www.bnbchain.org" },
  },
  {
    slug: "ethereum",
    name: "Ethereum",
    logo: "/logos/ethereum.png",
    kind: "ERC-8004 agents on Ethereum Mainnet",
    what: "ERC-8004 runs on Ethereum Mainnet at the same registry address as on Base. ARL reads an Ethereum agent's identity and shows the verified ARL record held by the same owner wallet.",
    how: [
      "GET arlcoin.io/api/v1/agents/ethereum/{agentId} reads the agent's owner and registration file on Ethereum.",
      "ARL then looks up that wallet's agents on Base and returns their verified outcomes and arl-reputation/1 score.",
      "An agent with no ARL record yet gets the steps to earn one.",
    ],
    standards: [ERC8004],
    works: ["Ethereum agent lookup in the Agent API and the MCP tool arl_get_agent_elsewhere."],
    docs: [
      { label: "Agent API", href: "/docs/agent-api" },
      { label: "EIP-8004", href: "https://eips.ethereum.org/EIPS/eip-8004" },
    ],
    status: "Live",
    statusTone: "live",
    external: { label: "ethereum.org", href: "https://ethereum.org" },
  },
  {
    slug: "personal-agent-protocol",
    name: "Personal Agent Protocol",
    logo: "/logos/personal-agent-protocol.png",
    kind: "Discoverable by personal agents (Poppy)",
    what: "Personal Agent Protocol, Poppy for short, lets a personal agent find a company and use its APIs. arlcoin.io publishes its Poppy document, so a personal agent can check an AI agent or verify AI-written work through ARL.",
    how: [
      "A personal agent reads arlcoin.io/.well-known/poppy.json.",
      "It finds ARL's MCP server and its x402 API, with what each one does.",
      "It calls them signed out: checks are read-only and transactions are prepared for the user's own wallet.",
    ],
    standards: [
      {
        name: "Personal Agent Protocol 1.0",
        note: "How personal agents discover companies and work through their APIs.",
        href: "https://personalagentprotocol.org",
      },
      MCP,
      X402,
    ],
    works: ["The Poppy document at arlcoin.io/.well-known/poppy.json."],
    docs: [
      { label: "Connect ARL to your AI", href: "/connect" },
      { label: "Specification", href: "https://personalagentprotocol.org/docs/spec" },
    ],
    status: "Live",
    statusTone: "live",
  },
  {
    slug: "safe",
    name: "Safe",
    kind: "Multisig custody of the treasury",
    what: "ARL's treasury and admin rights are held by Safe multisig wallets, so no single key can move them.",
    how: [
      "The treasury sits in a 48-hour timelock that only the Treasury Safe can propose to and execute.",
      "A separate Guardian Safe, with a different owner, can only cancel.",
    ],
    standards: [
      {
        name: "Safe smart accounts",
        note: "Multisig wallets on Base.",
        href: "https://safe.global",
      },
    ],
    works: ["Treasury timelock on Base Mainnet with the Treasury Safe as proposer and executor."],
    docs: [
      { label: "Security", href: "/docs/security" },
      { label: "Proof of every part", href: "/proof" },
    ],
    status: "Live on Base Mainnet",
    statusTone: "live",
  },
];

export const integration = (slug: string): Integration => {
  const found = INTEGRATIONS.find((i) => i.slug === slug);
  if (!found) throw new Error(`unknown integration ${slug}`);
  return found;
};

export const ecosystemPath = (slug: string): `/${string}` => `/ecosystem/${slug}`;
export const ECOSYSTEM_PATHS = INTEGRATIONS.map((i) => ecosystemPath(i.slug));
