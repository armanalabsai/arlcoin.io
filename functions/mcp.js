// Cloudflare Pages Function: arlcoin.io/mcp, the ARL MCP server over Streamable HTTP, stateless
// (packages/mcp/src/streamable.ts). No key, no transaction is ever sent; the verification tools
// open requests on the queue this site runs (packages/mcp/src/queueEnv.ts).
import { createPublicClient, fallback, http } from "viem";
import { base } from "viem/chains";

import { envQueue } from "../packages/mcp/src/queueEnv.ts";
import { handleMcpHttp } from "../packages/mcp/src/streamable.ts";
import { arlTools } from "../packages/mcp/src/tools.ts";

const chain = createPublicClient({
  chain: base,
  // retryCount 0: the fallback moves on to the next endpoint (see functions/api/v1).
  transport: fallback(
    ["https://base.drpc.org", "https://base-rpc.publicnode.com", "https://mainnet.base.org"].map(
      (url) => http(url, { timeout: 3000, retryCount: 0 }),
    ),
  ),
});
// The variables of the request being served: the queue's database is bound per request.
let queueEnv;
const tools = arlTools({ chain, queue: envQueue(() => queueEnv, chain) });

export function onRequest({ request, env }) {
  queueEnv = env;
  return handleMcpHttp(request, tools);
}
