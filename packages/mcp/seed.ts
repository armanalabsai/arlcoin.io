// Writes packages/mcp/log-seed.json: the stored log scans the Agent API starts from.
//
// The Agent API reads the verified history through cachedLogsProvider, which keeps each scan in
// Cloudflare's cache. A data centre with an empty cache would have to read the whole history
// again, through an endpoint that rate-limits Workers. This script reads it once from an ordinary
// machine and writes it in the form the cache holds, so a deployment starts close to the head.
//
//   node packages/mcp/seed.ts            (before a release; commit packages/mcp/log-seed.json)
//   node packages/mcp/seed.ts <file>     (a publisher: writes the snapshot somewhere else)
//
// The file holds public on-chain events only. An out-of-date seed is still correct: the provider
// reads whatever came after it. When the file to write already holds scans (a publisher's previous
// run, or the bundled seed), they are read first, so only the blocks after them are asked for: the
// public endpoint rate-limits a full re-scan of the history.

import { existsSync, readFileSync, writeFileSync } from "node:fs";

import { createPublicClient, custom } from "viem";
import { base } from "viem/chains";

import { getAgentScore } from "../sdk/src/agentScore.ts";
import { cachedLogsProvider } from "./src/cachedLogs.ts";

const RPC = process.env.ARL_SEED_RPC ?? "https://base-rpc.publicnode.com";
// The file to write: the first argument, or the seed bundled with the deployment.
const out = process.argv[2] ?? new URL("./log-seed.json", import.meta.url);
const store = new Map<string, string>(previousScans(out));
// The scans this run reads. A scan the earlier file holds for a filter that is no longer read
// (an evaluator that was replaced) is left out of the file this run writes.
const used = new Set<string>();

/** The scans an earlier run wrote to `file`; none when it is missing or unreadable. */
function previousScans(file: string | URL): [string, string][] {
  if (!existsSync(file)) return [];
  try {
    const parsed = JSON.parse(readFileSync(file, "utf8")) as Record<string, unknown>;
    return Object.entries(parsed).filter((e): e is [string, string] => typeof e[1] === "string");
  } catch {
    return [];
  }
}
const client = createPublicClient({
  chain: base,
  transport: custom(
    cachedLogsProvider({
      url: RPC,
      cache: {
        match: (k) => {
          used.add(k);
          return Promise.resolve(store.get(k));
        },
        put: (k, v) => {
          used.add(k);
          store.set(k, v);
          return Promise.resolve();
        },
      },
    }),
    { retryCount: 2 },
  ),
});

// Any agent id: the scans do not depend on it.
// The endpoint sometimes refuses a request; the provider then leaves it alone for 30 seconds, so
// wait longer than that before asking again. What was read stays in the store between attempts.
for (let attempt = 1; ; attempt++) {
  try {
    await getAgentScore(client as never, 1n, { wholeRange: true });
    break;
  } catch (e) {
    if (attempt === 5) throw e;
    await new Promise((r) => setTimeout(r, 35_000));
  }
}
for (const key of [...store.keys()]) if (!used.has(key)) store.delete(key);
if (store.size !== 2) throw new Error(`expected 2 scans, read ${String(store.size)}`);

writeFileSync(out, `${JSON.stringify(Object.fromEntries([...store].sort()), null, 2)}\n`);
for (const [key, value] of store) {
  const v = JSON.parse(value) as { from: string; to: string; logs: unknown[] };
  process.stdout.write(
    `${key.slice(0, 12)}: blocks ${v.from} to ${v.to}, ${String(v.logs.length)} logs\n`,
  );
}
