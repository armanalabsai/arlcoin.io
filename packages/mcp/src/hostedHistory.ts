// The stdio server reads the chain through public RPC endpoints. Most of them refuse the wide
// `eth_getLogs` ranges that the history tools need (an agent's score and record, the trust graph,
// the validators, a job's audit and receipt), so those tools failed out of the box. When a tool
// fails on such a log read, this asks the same tool of the hosted server at arlcoin.io/mcp, which
// keeps the scanned history. The answer says where it was read. Nothing is sent for tools that
// work locally, and setting ARL_RPC_URL (an endpoint that accepts wide log ranges) turns this off.

import type { Tool } from "./server.ts";

export const HOSTED_MCP = "https://arlcoin.io/mcp";

/** An error from a log read that the endpoint refused, as opposed to a bad argument or a revert. */
export function isLogRangeRefusal(error: unknown): boolean {
  if (error instanceof Error && error.name === "ToolInputError") return false;
  const text = error instanceof Error ? `${error.name} ${error.message}` : String(error);
  return /eth_getLogs|block range|ranges over|range is too large|too many blocks/i.test(text);
}

type Fetch = (
  url: string,
  init: { method: string; headers: Record<string, string>; body: string },
) => Promise<{
  ok: boolean;
  status: number;
  json(): Promise<unknown>;
}>;

async function callHosted(
  fetchFn: Fetch,
  url: string,
  name: string,
  args: Record<string, unknown>,
) {
  const res = await fetchFn(url, {
    method: "POST",
    headers: { "content-type": "application/json", accept: "application/json, text/event-stream" },
    body: JSON.stringify({
      jsonrpc: "2.0",
      id: 1,
      method: "tools/call",
      params: { name, arguments: args },
    }),
  });
  if (!res.ok) throw new Error(`hosted server answered ${res.status}`);
  const body = (await res.json()) as {
    result?: { content?: { type: string; text?: string }[]; isError?: boolean };
    error?: { message: string };
  };
  if (body.error) throw new Error(body.error.message);
  const text = body.result?.content?.find((c) => c.type === "text")?.text ?? "";
  if (body.result?.isError) throw new Error(text);
  return JSON.parse(text) as unknown;
}

/** The same tools, where a refused log read is answered by the hosted server instead. */
export function withHostedHistory(
  tools: readonly Tool[],
  opts: { url?: string; fetch?: Fetch } = {},
): Tool[] {
  const url = opts.url ?? HOSTED_MCP;
  const fetchFn: Fetch = opts.fetch ?? globalThis.fetch;
  return tools.map((tool) => ({
    ...tool,
    async run(args) {
      try {
        return await tool.run(args);
      } catch (error) {
        if (!isLogRangeRefusal(error)) throw error;
        let answer: unknown;
        try {
          answer = await callHosted(fetchFn, url, tool.name, args);
        } catch {
          throw error; // the local error says more than a failed fallback
        }
        return typeof answer === "object" && answer !== null && !Array.isArray(answer)
          ? { ...answer, readVia: url }
          : answer;
      }
    },
  }));
}
