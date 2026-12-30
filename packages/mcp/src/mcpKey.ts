// An optional key for the MCP endpoint (arlcoin.io/mcp). The endpoint stays open: a request
// without a key is served as before. A directory that only lists servers with an API key can send
// one of the keys this site already issues (check_accounts, scripts/issue-check-key.mjs), in
// x-arl-key or as a bearer token; a key that is sent is checked, and an unknown or revoked one
// is refused.
import { sha256Hex, type CheckAccount } from "./paidChecks.ts";

export interface McpKeyStore {
  account(keyHash: string): Promise<CheckAccount | undefined>;
}

const HEADERS = {
  "content-type": "application/json; charset=utf-8",
  "access-control-allow-origin": "*",
  "x-content-type-options": "nosniff",
  "cache-control": "no-store",
};

const refuse = (status: number, error: string) =>
  new Response(`${JSON.stringify({ error })}\n`, {
    status,
    headers:
      status === 401 ? { ...HEADERS, "www-authenticate": 'Bearer realm="ARL MCP"' } : HEADERS,
  });

/** The key a request carries, from x-arl-key or a bearer token; none when it sends neither. */
function keyOf(request: Request): string | undefined {
  const own = request.headers.get("x-arl-key")?.trim();
  if (own) return own;
  const bearer = /^bearer\s+(\S+)\s*$/i.exec(request.headers.get("authorization") ?? "");
  return bearer?.[1];
}

/** The answer that refuses the request, or nothing when it may go on to the MCP server. */
export async function mcpKeyGate(
  request: Request,
  store: McpKeyStore | undefined,
): Promise<Response | undefined> {
  if (request.method === "OPTIONS") return undefined;
  const key = keyOf(request);
  if (!key) return undefined;
  if (!store) return refuse(503, "keys cannot be checked right now");
  let account: CheckAccount | undefined;
  try {
    account = await store.account(await sha256Hex(key));
  } catch {
    return refuse(503, "keys cannot be checked right now");
  }
  if (!account) return refuse(401, "unknown key");
  if (account.revokedAt !== undefined) return refuse(401, "this key was revoked");
  return undefined;
}
