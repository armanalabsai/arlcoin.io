// Cloudflare Pages Function: arlcoin.io/api/v1/* (Agent API v1). The routes and the rule live in
// packages/mcp/src/http.ts; they are the MCP server's tools over HTTP. Read-only: no key, no
// transaction is ever sent.
import { createPublicClient, custom, fallback, http } from "viem";
import { base } from "viem/chains";

import logSeed from "../../../packages/mcp/log-seed.json";
import { cachedLogsProvider, freshestSnapshot } from "../../../packages/mcp/src/cachedLogs.ts";
import { handleHttp } from "../../../packages/mcp/src/http.ts";
import { logIndex } from "../../../packages/mcp/src/logIndex.ts";
import {
  QUEUE_PATH,
  d1Store,
  handleQueue,
  openListCache,
  withOpenListCache,
} from "../../../packages/mcp/src/queue.ts";
import {
  CLASSROOM_PATH,
  d1ClassroomStore,
  handleClassroom,
} from "../../../packages/mcp/src/classroom.ts";
import { envQueue, stakeReader } from "../../../packages/mcp/src/queueEnv.ts";
import {
  PRESENCE_PATH,
  d1PresenceStore,
  handlePresence,
} from "../../../packages/mcp/src/presence.ts";
import { arlTools } from "../../../packages/mcp/src/tools.ts";

// Validators poll the open requests every 15 seconds; one database read per 10 seconds per
// worker serves them all and keeps D1 row reads inside the daily allowance.
const OPEN_LIST = openListCache();

// Public Base endpoints, tried in order. retryCount is 0 because the fallback already moves on to
// the next endpoint: retrying one that refuses Worker requests cost every read seconds.
const RPCS = [
  "https://base.drpc.org",
  "https://base-rpc.publicnode.com",
  "https://mainnet.base.org",
];
const chain = createPublicClient({
  chain: base,
  transport: fallback(RPCS.map((url) => http(url, { timeout: 3000, retryCount: 0 }))),
});
// The verified history (agent score, passport, trust graph, audit trail, validators) is read
// through a provider that holds each log scan as one stored entry (packages/mcp/src/cachedLogs.ts).
// Public endpoints refuse most log requests that come from Cloudflare, so the scans come from
// outside: the seed bundled with this deployment, and a snapshot published every few minutes (see
// SNAPSHOT_URLS). The provider presents the chain as of the block the scans reach, so
// every answer is a few minutes behind the head and names the block it was read at. LOG_RPC and
// NARROW_RPC remain for a range the stored scans do not cover.
const LOG_RPC = "https://base-rpc.publicnode.com";
const NARROW_RPC = "https://base.gateway.tenderly.co";
// Two publishers write the same file: the operator's machine every ten minutes (the data/history
// branch) and the History snapshot workflow whenever GitHub runs its schedule (the release). The
// fresher copy is used.
const SNAPSHOT_URLS = [
  "https://raw.githubusercontent.com/armanalabsai/arlcoin.io/data/history/log-seed.json",
  "https://github.com/armanalabsai/arlcoin.io/releases/download/history-snapshot/log-seed.json",
];
// Two tiers (packages/mcp/src/logIndex.ts): this data centre's cache, and the D1 database
// `arl-index` shared by every data centre (INDEX_DB, bound per request in onRequest).
const logCache = logIndex({
  async match(key) {
    const hit = await caches.default.match(`https://arl-log-cache.invalid/v3/${key}`);
    return hit ? hit.text() : undefined;
  },
  put(key, value) {
    return caches.default.put(
      `https://arl-log-cache.invalid/v3/${key}`,
      new Response(value, { headers: { "cache-control": "public, max-age=31536000, immutable" } }),
    );
  },
});
const logReader = createPublicClient({
  chain: base,
  transport: custom(
    cachedLogsProvider({
      url: LOG_RPC,
      // 20 requests per scan and two scans per answer stay inside a Worker's 50 subrequests.
      narrow: { url: NARROW_RPC, maxSpan: 1000n, maxRequests: 20 },
      // State reads at the pinned block take turns over these; each rate-limits Workers in bursts,
      // so a read they all refuse is asked again after a pause (cachedLogs.ts).
      readUrls: ["https://base.drpc.org", LOG_RPC, NARROW_RPC, "https://mainnet.base.org"],
      cache: logCache,
      // Where a data centre with an empty cache starts (packages/mcp/seed.ts).
      seed: logSeed,
      snapshot: async () =>
        freshestSnapshot(
          await Promise.all([
            // Published to D1 by the operator's machine (scripts/publish-snapshot-d1.mjs), so the
            // API keeps a fresh history when GitHub cannot be reached.
            logCache.snapshot(),
            ...SNAPSHOT_URLS.map((url) =>
              fetch(url, { cf: { cacheTtl: 120, cacheEverything: true } })
                .then((res) => (res.ok ? res.json() : undefined))
                .catch(() => undefined),
            ),
          ]),
        ),
      pinned: true,
    }),
    { retryCount: 0 },
  ),
});
// The variables of the request being served, for the verification tools (/api/v1/verifications).
let queueEnv;
const tools = arlTools({
  chain,
  logReader,
  wholeRangeLogs: true,
  queue: envQueue(() => queueEnv, chain),
});

/** GET /api/v1/health: how each endpoint answers from here, for the uptime monitor. */
async function health() {
  const rpcs = await Promise.all(
    RPCS.map(async (url) => {
      const started = Date.now();
      try {
        const client = createPublicClient({
          chain: base,
          transport: http(url, { timeout: 3000, retryCount: 0 }),
        });
        const block = await client.getBlockNumber({ cacheTime: 0 });
        return {
          host: new URL(url).host,
          ok: true,
          ms: Date.now() - started,
          block: String(block),
        };
      } catch {
        return { host: new URL(url).host, ok: false, ms: Date.now() - started };
      }
    }),
  );
  const ok = rpcs.some((r) => r.ok);
  return new Response(JSON.stringify({ ok, rpcs }, null, 2), {
    status: ok ? 200 : 503,
    headers: { "content-type": "application/json; charset=utf-8", "cache-control": "no-store" },
  });
}

// The fee for opening a verification request (packages/mcp/src/queue.ts): off unless
// FEE_RECIPIENT is set in the Pages project's variables, with FEE_USDC and/or FEE_ARL in base units.
function queueFee(env) {
  const recipient = env.FEE_RECIPIENT;
  if (!recipient || !/^0x[0-9a-fA-F]{40}$/.test(recipient)) return undefined;
  const amount = (v) => (v && /^[0-9]{1,30}$/.test(v) ? BigInt(v) : undefined);
  const fee = { recipient, usdc: amount(env.FEE_USDC), arl: amount(env.FEE_ARL) };
  return fee.usdc || fee.arl ? fee : undefined;
}

const TRANSFER_TOPIC = "0xddf252ad1be2c89b69c2b068fc378daa952ba7f163c4a11628f55a4df523b3ef";

// The ERC-20 transfers of a successful transaction; none when it failed or is unknown.
async function readTransfers(hash) {
  let receipt;
  try {
    receipt = await chain.getTransactionReceipt({ hash });
  } catch {
    return [];
  }
  if (receipt.status !== "success") return [];
  return receipt.logs
    .filter((l) => l.topics[0] === TRANSFER_TOPIC && l.topics.length === 3)
    .map((l) => ({
      token: l.address,
      to: `0x${l.topics[2].slice(26)}`,
      amount: BigInt(l.data),
    }));
}

export function onRequest({ request, env }) {
  logCache.bind(env.INDEX_DB);
  queueEnv = env;
  // The verification request queue (packages/mcp/src/queue.ts) keeps its rows in the D1 database
  // `arl-verification`, bound as VERIFICATION_DB in wrangler.toml.
  // Which validators are running now (packages/mcp/src/presence.ts), in the same database.
  if (PRESENCE_PATH.test(new URL(request.url).pathname)) {
    if (!env.VERIFICATION_DB) {
      return new Response(JSON.stringify({ error: "presence is not configured" }), {
        status: 503,
        headers: { "content-type": "application/json; charset=utf-8" },
      });
    }
    return handlePresence(request, d1PresenceStore(env.VERIFICATION_DB), {
      readStake: stakeReader(chain),
    });
  }
  // ARL for universities: class codes (packages/mcp/src/classroom.ts), in the same database.
  // EDU_ADMIN_TOKEN lets the team issue a sign-in link until an email service is set up.
  if (CLASSROOM_PATH.test(new URL(request.url).pathname)) {
    if (!env.VERIFICATION_DB) {
      return new Response(JSON.stringify({ error: "the classroom is not configured" }), {
        status: 503,
        headers: { "content-type": "application/json; charset=utf-8" },
      });
    }
    return handleClassroom(request, d1ClassroomStore(env.VERIFICATION_DB), {
      origin: "https://arlcoin.io",
      queue: d1Store(env.VERIFICATION_DB),
      ...(env.EDU_ADMIN_TOKEN ? { adminToken: env.EDU_ADMIN_TOKEN } : {}),
    });
  }
  if (QUEUE_PATH.test(new URL(request.url).pathname)) {
    if (!env.VERIFICATION_DB) {
      return new Response(JSON.stringify({ error: "the request queue is not configured" }), {
        status: 503,
        headers: { "content-type": "application/json; charset=utf-8" },
      });
    }
    return handleQueue(request, withOpenListCache(d1Store(env.VERIFICATION_DB), OPEN_LIST, 10), {
      fee: queueFee(env),
      readTransfers,
      readStake: stakeReader(chain),
    });
  }
  if (
    request.method === "GET" &&
    new URL(request.url).pathname.replace(/\/$/, "") === "/api/v1/health"
  ) {
    return health();
  }
  return handleHttp(request, tools);
}
