// Shared by the Pages Functions that answer with the ARL tools (api/v1, mcp, a2a): the Base
// client and the reader of the verified history, so each surface gives the same answers.
import { createPublicClient, custom, fallback, http } from "viem";
import { base } from "viem/chains";

import logSeed from "../../packages/mcp/log-seed.json";
import { cachedLogsProvider, freshestSnapshot } from "../../packages/mcp/src/cachedLogs.ts";
import { logIndex } from "../../packages/mcp/src/logIndex.ts";

// Public Base endpoints, tried in order. retryCount is 0 because the fallback already moves on to
// the next endpoint: retrying one that refuses Worker requests cost every read seconds.
export const RPCS = [
  "https://base.drpc.org",
  "https://base-rpc.publicnode.com",
  "https://mainnet.base.org",
];
export const chain = createPublicClient({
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
export const logCache = logIndex({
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
export const logReader = createPublicClient({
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
