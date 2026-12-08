// Cloudflare Pages Function: arlcoin.io/mcp, the ARL MCP server over Streamable HTTP, stateless
// (packages/mcp/src/streamable.ts). No key, no transaction is ever sent; the verification tools
// open requests on the queue this site runs (packages/mcp/src/queueEnv.ts).
import { envQueue } from "../packages/mcp/src/queueEnv.ts";
import { handleMcpHttp } from "../packages/mcp/src/streamable.ts";
import { arlTools } from "../packages/mcp/src/tools.ts";
import { chain, logCache, logReader } from "./_shared/history.js";

// The variables of the request being served: the queue's database is bound per request.
let queueEnv;
// The verified history is read as /api/v1 reads it (functions/_shared/history.js): public
// endpoints refuse most log requests from Cloudflare.
const tools = arlTools({
  chain,
  logReader,
  wholeRangeLogs: true,
  queue: envQueue(() => queueEnv, chain),
});

export function onRequest({ request, env }) {
  logCache.bind(env.INDEX_DB);
  queueEnv = env;
  return handleMcpHttp(request, tools);
}
