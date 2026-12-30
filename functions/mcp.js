// Cloudflare Pages Function: arlcoin.io/mcp, the ARL MCP server over Streamable HTTP, stateless
// (packages/mcp/src/streamable.ts). No wallet key, no transaction is ever sent; the verification
// tools open requests on the queue this site runs (packages/mcp/src/queueEnv.ts). The endpoint is
// open; a caller that sends one of this site's API keys has it checked first
// (packages/mcp/src/mcpKey.ts).
import { mcpKeyGate } from "../packages/mcp/src/mcpKey.ts";
import { d1PaidCheckStore } from "../packages/mcp/src/paidChecks.ts";
import { envQueue } from "../packages/mcp/src/queueEnv.ts";
import { handleMcpHttp } from "../packages/mcp/src/streamable.ts";
import { arlTools } from "../packages/mcp/src/tools.ts";
import { countingX402Tool, d1CountStore } from "../packages/mcp/src/x402Count.ts";
import { chain, logCache, logReader } from "./_shared/history.js";

// The variables of the request being served: the queue's database is bound per request.
let queueEnv;
// The verified history is read as /api/v1 reads it (functions/_shared/history.js): public
// endpoints refuse most log requests from Cloudflare.
// Each arl_check_x402_payment answer adds one to the seller's public count
// (packages/mcp/src/x402Count.ts, GET /api/v1/checks/x402/{payTo}); only seller, day and answer.
const countStore = {
  add: (...a) =>
    queueEnv?.VERIFICATION_DB
      ? d1CountStore(queueEnv.VERIFICATION_DB).add(...a)
      : Promise.resolve(),
  days: () => Promise.resolve([]),
};
const tools = arlTools({
  chain,
  logReader,
  wholeRangeLogs: true,
  queue: envQueue(() => queueEnv, chain),
}).map((t) => (t.name === "arl_check_x402_payment" ? countingX402Tool(t, countStore) : t));

export async function onRequest({ request, env }) {
  const refused = await mcpKeyGate(
    request,
    env.VERIFICATION_DB ? d1PaidCheckStore(env.VERIFICATION_DB) : undefined,
  );
  if (refused) return refused;
  logCache.bind(env.INDEX_DB);
  queueEnv = env;
  return handleMcpHttp(request, tools);
}
