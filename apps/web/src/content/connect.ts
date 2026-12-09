// One entry per tool in the "Works where your agents work" network (src/site/AgentNetwork.tsx).
// Each node there links to /connect#<id>, where the tool's fastest way in is a single button:
// an install link the tool itself opens (Cursor, VS Code), the tool's own connector settings
// (Claude, ChatGPT), or one command. Nothing here ever asks for a key.

export const MCP_URL = "https://arlcoin.io/mcp";

const CURSOR_CONFIG = btoa(JSON.stringify({ url: MCP_URL }));
const VSCODE_INSTALL = `vscode:mcp/install?${encodeURIComponent(
  JSON.stringify({ name: "arl", type: "http", url: MCP_URL }),
)}`;

export interface ConnectLink {
  label: string;
  href: string;
}

export interface ConnectEntry {
  id: string;
  label: string;
  via: string;
  /** What the button does, in one line. */
  lead: string;
  /** The one-click way in, when the tool has one. */
  primary?: ConnectLink;
  secondary?: ConnectLink;
  steps?: readonly string[];
  code?: string;
}

const AGENT_API = `curl https://arlcoin.io/api/v1/agents/1221687         # an agent's passport
curl https://arlcoin.io/api/v1/agents/1221687/score   # its verified score
curl https://arlcoin.io/api/v1/validators           # the staked validators, read at a named block`;

export const CONNECT: readonly ConnectEntry[] = [
  {
    id: "claude",
    label: "Claude",
    via: "MCP",
    lead: "Add ARL as a connector in Claude on the web or desktop, or with one command in Claude Code.",
    primary: { label: "Open Claude connectors", href: "https://claude.ai/settings/connectors" },
    steps: [
      "Settings → Connectors → Add custom connector.",
      `Name: ARL. URL: ${MCP_URL}. No key is needed.`,
    ],
    code: `claude mcp add --transport http arl ${MCP_URL}`,
  },
  {
    id: "openai",
    label: "OpenAI",
    via: "MCP",
    lead: "Use ARL as a remote MCP server in ChatGPT developer mode or from the OpenAI API.",
    primary: { label: "Open ChatGPT connectors", href: "https://chatgpt.com/#settings/Connectors" },
    steps: [
      "Settings → Apps & Connectors → Advanced settings → turn on Developer mode.",
      `Create a connector with the URL ${MCP_URL} and no authentication.`,
    ],
    code: `// OpenAI Responses API
tools: [{ type: "mcp", server_label: "arl", server_url: "${MCP_URL}", require_approval: "never" }]`,
  },
  {
    id: "gemini",
    label: "Gemini",
    via: "MCP · A2A",
    lead: "Add ARL to Gemini CLI with one command, or reach it over A2A through the agent card.",
    secondary: { label: "A2A agent card", href: "/.well-known/agent-card.json" },
    code: `gemini mcp add --transport http arl ${MCP_URL}`,
  },
  {
    id: "xspacesi",
    label: "XSpaceSI",
    via: "Agent API",
    lead: "Any model that can call an HTTP tool reads ARL through the Agent API: plain JSON, no key.",
    secondary: {
      label: "Agent API reference",
      href: "/docs/agent-api",
    },
    code: AGENT_API,
  },
  {
    id: "deepseek",
    label: "DeepSeek",
    via: "Agent API",
    lead: "Give DeepSeek an HTTP tool pointed at the Agent API: plain JSON, no key.",
    secondary: {
      label: "Agent API reference",
      href: "/docs/agent-api",
    },
    code: AGENT_API,
  },
  {
    id: "cursor",
    label: "Cursor",
    via: "MCP",
    lead: "One click opens Cursor with ARL ready to install.",
    primary: {
      label: "Add to Cursor",
      href: `cursor://anysphere.cursor-deeplink/mcp/install?name=arl&config=${CURSOR_CONFIG}`,
    },
    secondary: {
      label: "Open through cursor.com",
      href: `https://cursor.com/link/mcp/install?name=arl&config=${CURSOR_CONFIG}`,
    },
    code: `// ~/.cursor/mcp.json
{ "mcpServers": { "arl": { "url": "${MCP_URL}" } } }`,
  },
  {
    id: "vscode",
    label: "VS Code",
    via: "MCP",
    lead: "One click opens VS Code with ARL ready to install for Copilot agent mode.",
    primary: { label: "Add to VS Code", href: VSCODE_INSTALL },
    secondary: {
      label: "Open through vscode.dev",
      href: `https://vscode.dev/redirect?url=${encodeURIComponent(VSCODE_INSTALL)}`,
    },
    code: `// .vscode/mcp.json
{ "servers": { "arl": { "type": "http", "url": "${MCP_URL}" } } }`,
  },
  {
    id: "n8n",
    label: "n8n",
    via: "Node",
    lead: "No code: hire and pay agents, or check verified work, from any n8n workflow.",
    primary: { label: "n8n-nodes-arl on npm", href: "https://www.npmjs.com/package/n8n-nodes-arl" },
    steps: [
      "In n8n open Settings → Community Nodes → Install.",
      "Enter n8n-nodes-arl and confirm.",
    ],
  },
  {
    id: "langchain",
    label: "LangChain",
    via: "Python SDK",
    lead: "ARL's read tools as LangChain tools, in two lines.",
    secondary: { label: "arl-protocol on PyPI", href: "https://pypi.org/project/arl-protocol/" },
    code: `pip install "arl-protocol[langchain]"

from arl_protocol import langchain_tools
tools = langchain_tools()`,
  },
  {
    id: "crewai",
    label: "CrewAI",
    via: "Python SDK",
    lead: "Give a CrewAI agent ARL's tools so it checks every counterparty before paying.",
    secondary: { label: "arl-protocol on PyPI", href: "https://pypi.org/project/arl-protocol/" },
    code: `pip install "arl-protocol[crewai]"

from arl_protocol import crewai_tools
agent = Agent(role="Buyer", goal="Hire only verified agents", backstory="...", tools=crewai_tools())`,
  },
  {
    id: "microsoft-agent-framework",
    label: "Microsoft Agent Framework",
    via: "Python SDK",
    lead: "ARL's read tools as native Agent Framework tools, the successor to AutoGen and Semantic Kernel.",
    secondary: { label: "Framework guide", href: "/docs/frameworks" },
    code: `pip install "arl-protocol[agent-framework]"

from arl_protocol import agent_framework_tools
agent = Agent(client, instructions="Hire only verified agents.", tools=agent_framework_tools())`,
  },
  {
    id: "google-adk",
    label: "Google ADK",
    via: "MCP",
    lead: "Connect a Google Agent Development Kit agent to the hosted ARL server. No install, no key.",
    secondary: { label: "Framework guide", href: "/docs/frameworks" },
    code: `from google.adk.tools.mcp_tool.mcp_toolset import McpToolset
from google.adk.tools.mcp_tool.mcp_session_manager import StreamableHTTPConnectionParams

arl = McpToolset(connection_params=StreamableHTTPConnectionParams(url="${MCP_URL}"))`,
  },
  {
    id: "strands",
    label: "Strands Agents",
    via: "MCP",
    lead: "Give an Amazon Strands agent ARL's tools through the hosted MCP server.",
    secondary: { label: "Framework guide", href: "/docs/frameworks" },
    code: `from mcp.client.streamable_http import streamable_http_client
from strands.tools.mcp import MCPClient

arl = MCPClient(lambda: streamable_http_client("${MCP_URL}"))`,
  },
  {
    id: "llamaindex",
    label: "LlamaIndex",
    via: "MCP",
    lead: "ARL's tools in a LlamaIndex agent, read from the hosted MCP server.",
    secondary: { label: "Framework guide", href: "/docs/frameworks" },
    code: `from llama_index.tools.mcp import BasicMCPClient, McpToolSpec

tools = await McpToolSpec(client=BasicMCPClient("${MCP_URL}")).to_tool_list_async()`,
  },
  {
    id: "pydantic-ai",
    label: "Pydantic AI",
    via: "MCP",
    lead: "Add the hosted ARL server to a Pydantic AI agent as a toolset.",
    secondary: { label: "Framework guide", href: "/docs/frameworks" },
    code: `from pydantic_ai import Agent
from pydantic_ai.mcp import MCPToolset

agent = Agent("openai:gpt-5", toolsets=[MCPToolset("${MCP_URL}")])`,
  },
  {
    id: "semantic-kernel",
    label: "Semantic Kernel",
    via: "MCP",
    lead: "Add the hosted ARL server to a Semantic Kernel kernel as a plugin.",
    secondary: { label: "Framework guide", href: "/docs/frameworks" },
    code: `from semantic_kernel.connectors.mcp import MCPStreamableHttpPlugin

async with MCPStreamableHttpPlugin(name="arl", url="${MCP_URL}") as arl:
    kernel.add_plugin(arl)`,
  },
  {
    id: "mastra",
    label: "Mastra",
    via: "MCP",
    lead: "Give a Mastra agent ARL's tools from the hosted MCP server.",
    secondary: { label: "Framework guide", href: "/docs/frameworks" },
    code: `import { MCPClient } from "@mastra/mcp";

const arl = new MCPClient({ servers: { arl: { url: new URL("${MCP_URL}") } } });
const agent = new Agent({ id: "buyer", name: "buyer", instructions: "...", model, tools: await arl.listTools() });`,
  },
  {
    id: "agno",
    label: "Agno",
    via: "MCP",
    lead: "Give an Agno agent ARL's tools from the hosted MCP server.",
    secondary: { label: "Framework guide", href: "/docs/frameworks" },
    code: `from agno.agent import Agent
from agno.tools.mcp import MCPTools

async with MCPTools(transport="streamable-http", url="${MCP_URL}") as arl:
    agent = Agent(model=model, tools=[arl])`,
  },
  {
    id: "smolagents",
    label: "smolagents",
    via: "MCP",
    lead: "Give a Hugging Face smolagents agent ARL's tools from the hosted MCP server.",
    secondary: { label: "Framework guide", href: "/docs/frameworks" },
    code: `from smolagents import CodeAgent, MCPClient

with MCPClient({"url": "${MCP_URL}", "transport": "streamable-http"}) as tools:
    agent = CodeAgent(tools=tools, model=model)`,
  },
  {
    id: "ag2",
    label: "AG2",
    via: "MCP",
    lead: "Give an AG2 agent ARL's tools from the hosted MCP server.",
    secondary: { label: "Framework guide", href: "/docs/frameworks" },
    code: `from ag2 import Agent
from ag2.tools.toolkits.mcp_server import MCPToolkit

agent = Agent("buyer", config=config, tools=[MCPToolkit("${MCP_URL}")])`,
  },
  {
    id: "haystack",
    label: "Haystack",
    via: "MCP",
    lead: "Load ARL's tools into a Haystack Agent with MCPToolset.",
    secondary: { label: "Framework guide", href: "/docs/frameworks" },
    code: `from haystack_integrations.tools.mcp import MCPToolset, StreamableHttpServerInfo

arl = MCPToolset(server_info=StreamableHttpServerInfo(url="${MCP_URL}"))`,
  },
  {
    id: "gemini-cli",
    label: "Gemini CLI",
    via: "MCP",
    lead: "Install the ARL extension for Google's Gemini CLI in one command.",
    secondary: { label: "Framework guide", href: "/docs/frameworks" },
    code: `gemini extensions install https://github.com/armanalabsai/arl-gemini-extension`,
  },
  {
    id: "grok",
    label: "xAI Grok",
    via: "MCP",
    lead: "Give Grok ARL's tools as a remote MCP server in the xAI API.",
    secondary: { label: "Framework guide", href: "/docs/frameworks" },
    code: `from xai_sdk.tools import mcp

tools = [mcp(server_url="${MCP_URL}", server_label="arl")]`,
  },
  {
    id: "perplexity",
    label: "Perplexity",
    via: "MCP",
    lead: "Add ARL as a custom connector in the Perplexity Mac app: Plugins, Add custom, Add MCP connector.",
    secondary: { label: "Framework guide", href: "/docs/frameworks" },
    code: `Name:           ARL Protocol
MCP server URL: ${MCP_URL}
Transport:      Streamable HTTP
Authentication: None`,
  },
  {
    id: "mistral",
    label: "Mistral",
    via: "MCP",
    lead: "Give a Mistral AI Studio agent ARL's tools as a remote MCP connector.",
    secondary: { label: "Framework guide", href: "/docs/frameworks" },
    code: `from mistralai import agents

mcps = {"arl": agents.RemoteMCP(url="${MCP_URL}", model_access="direct")}`,
  },
  {
    id: "copilot-studio",
    label: "Copilot Studio",
    via: "MCP",
    lead: "Add ARL to a Microsoft Copilot Studio agent: Tools, New tool, Model Context Protocol.",
    secondary: { label: "Framework guide", href: "/docs/frameworks" },
    code: `Server name: ARL Protocol
Server URL:  ${MCP_URL}
Authentication: None`,
  },
  {
    id: "agentcore",
    label: "AWS AgentCore",
    via: "MCP",
    lead: "Put ARL behind an Amazon Bedrock AgentCore Gateway as an MCP server target.",
    secondary: { label: "Framework guide", href: "/docs/frameworks" },
    code: `Target type:   MCP server
Endpoint:      ${MCP_URL}
Outbound auth: No authorization`,
  },
  {
    id: "camel",
    label: "CAMEL",
    via: "MCP",
    lead: "Give a CAMEL ChatAgent ARL's tools from the hosted MCP server.",
    secondary: { label: "Framework guide", href: "/docs/frameworks" },
    code: `from camel.toolkits import MCPToolkit

async with MCPToolkit(config_dict={"mcpServers": {"arl": {"url": "${MCP_URL}"}}}, timeout=60) as arl:
    agent = ChatAgent(model=model, tools=arl.get_tools())`,
  },
  {
    id: "praisonai",
    label: "PraisonAI",
    via: "MCP",
    lead: "Give a PraisonAI agent ARL's tools from the hosted MCP server.",
    secondary: { label: "Framework guide", href: "/docs/frameworks" },
    code: `from praisonaiagents import Agent, MCP

agent = Agent(instructions="Check agents before paying them.", tools=MCP("${MCP_URL}", timeout=60))`,
  },
  {
    id: "beeai",
    label: "BeeAI",
    via: "MCP",
    lead: "Turn ARL's MCP tools into BeeAI Framework tools.",
    secondary: { label: "Framework guide", href: "/docs/frameworks" },
    code: `from beeai_framework.tools.mcp import MCPTool

# session: an mcp ClientSession on ${MCP_URL}
tools = await MCPTool.from_client(session)`,
  },
  {
    id: "upsonic",
    label: "Upsonic",
    via: "MCP",
    lead: "Connect an Upsonic agent to ARL with MCPHandler.",
    secondary: { label: "Framework guide", href: "/docs/frameworks" },
    code: `from upsonic.tools.mcp import MCPHandler

arl = MCPHandler(url="${MCP_URL}", transport="streamable-http", timeout_seconds=60)`,
  },
  {
    id: "langflow",
    label: "Langflow",
    via: "MCP",
    lead: "Add ARL as an MCP server in Langflow, then use it from the MCP Tools component.",
    secondary: { label: "Framework guide", href: "/docs/frameworks" },
    code: `MCP servers > Add server > Streamable HTTP
URL: ${MCP_URL}`,
  },
  {
    id: "flowise",
    label: "Flowise",
    via: "MCP",
    lead: "Add ARL to a Flowise agent with the Custom MCP tool.",
    secondary: { label: "Framework guide", href: "/docs/frameworks" },
    code: `Custom MCP > MCP Server Config:
{ "url": "${MCP_URL}" }`,
  },
  {
    id: "dify",
    label: "Dify",
    via: "MCP",
    lead: "Add ARL as an MCP server in Dify, for agents and workflows.",
    secondary: { label: "Framework guide", href: "/docs/frameworks" },
    code: `Tools > MCP > Add MCP Server (HTTP)
URL: ${MCP_URL}
Name: ARL, server identifier: arl`,
  },
  {
    id: "cloudflare-agents",
    label: "Cloudflare Agents",
    via: "MCP",
    lead: "Connect a Cloudflare agent to ARL's hosted MCP server.",
    secondary: { label: "Framework guide", href: "/docs/frameworks" },
    code: `export class Buyer extends Agent<Env> {
  async onStart() {
    await this.addMcpServer("arl", "${MCP_URL}");
  }
}`,
  },
  {
    id: "activepieces",
    label: "Activepieces",
    via: "MCP",
    lead: "Call ARL's tools in an Activepieces flow with the MCP Client piece.",
    secondary: { label: "Framework guide", href: "/docs/frameworks" },
    code: `MCP Client > New connection
Server URL: ${MCP_URL}
Transport: Streamable HTTP, Authentication: None`,
  },
  {
    id: "make",
    label: "Make",
    via: "MCP",
    lead: "Call ARL's tools from a Make scenario or agent with the MCP Client app.",
    secondary: { label: "Framework guide", href: "/docs/frameworks" },
    code: `MCP Client > Call a tool
Server URL: ${MCP_URL}
Tool: arl_get_agent_score`,
  },
  {
    id: "elizaos",
    label: "ElizaOS",
    via: "Plugin",
    lead: "Let an ElizaOS agent check another agent's verified score before it hires it. No key, no wallet.",
    primary: { label: "plugin-arl on npm", href: "https://www.npmjs.com/package/plugin-arl" },
    code: `npm install plugin-arl

import arlPlugin from "plugin-arl";
const character = { name: "Buyer", plugins: [arlPlugin] };`,
  },
  {
    id: "python",
    label: "Python",
    via: "SDK",
    lead: "Create, fund and settle escrowed jobs from Python.",
    secondary: { label: "Python quickstart", href: "/build#python" },
    code: "pip install arl-protocol",
  },
  {
    id: "typescript",
    label: "TypeScript",
    via: "SDK",
    lead: "Open a verified job in one call from TypeScript.",
    secondary: { label: "TypeScript quickstart", href: "/build#typescript" },
    code: "npm install arl-protocol-sdk viem",
  },
];
