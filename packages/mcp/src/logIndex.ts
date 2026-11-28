// The Agent API's stored log scans (cachedLogs.ts `LogCache`) in two tiers: the data centre's
// cache, fast but empty in every new location, and a D1 table shared by all of them (`log_cache`
// in the database `arl-index`, db/index/), so a cold location starts from the last scan instead of
// the chain. D1 is bound per request and each request may use at most `budget` D1 queries, which
// keeps a Worker inside its per-invocation limit; past that, or without a binding, only the edge
// tier is used. A failing D1 query is treated as a miss.

import type { LogCache } from "./cachedLogs.ts";
import type { D1Like } from "./queue.ts";

/** The data centre's cache, as `caches.default` offers it. */
export interface EdgeCache {
  match(key: string): Promise<string | undefined>;
  put(key: string, value: string): Promise<void>;
}

export interface LogIndex extends LogCache {
  /** Binds the D1 database for the request being served and resets its query budget. */
  bind(db: D1Like | undefined): void;
  /**
   * The history snapshot the operator's machine publishes to D1 (`snapshots`, name `log-seed`),
   * for `freshestSnapshot` next to the other copies; undefined when there is none or it is unread.
   */
  snapshot(): Promise<Readonly<Record<string, string>> | undefined>;
}

export function logIndex(edge: EdgeCache, budget = 24): LogIndex {
  let db: D1Like | undefined;
  let left = 0;
  const query = async <T>(run: (d: D1Like) => Promise<T>): Promise<T | undefined> => {
    if (!db || left <= 0) return undefined;
    left -= 1;
    try {
      return await run(db);
    } catch {
      return undefined;
    }
  };
  return {
    bind(next) {
      db = next;
      left = budget;
    },
    async snapshot() {
      const row = (await query((d) =>
        d.prepare("SELECT body FROM snapshots WHERE name = 'log-seed'").bind().first(),
      )) as { body?: unknown } | null | undefined;
      if (!row || typeof row.body !== "string") return undefined;
      try {
        const parsed = JSON.parse(row.body) as unknown;
        if (typeof parsed !== "object" || parsed === null || Array.isArray(parsed))
          return undefined;
        return Object.values(parsed).every((v) => typeof v === "string")
          ? (parsed as Record<string, string>)
          : undefined;
      } catch {
        return undefined;
      }
    },
    async match(key) {
      const hit = await edge.match(key);
      if (hit !== undefined) return hit;
      const row = (await query((d) =>
        d.prepare("SELECT value FROM log_cache WHERE key = ?").bind(key).first(),
      )) as { value?: unknown } | null | undefined;
      if (row && typeof row.value === "string") {
        await edge.put(key, row.value).catch(() => undefined);
        return row.value;
      }
      return undefined;
    },
    async put(key, value) {
      await edge.put(key, value);
      await query((d) =>
        d
          .prepare(
            "INSERT INTO log_cache (key, value, updated_at) VALUES (?, ?, ?) ON CONFLICT (key) DO UPDATE SET value = excluded.value, updated_at = excluded.updated_at",
          )
          .bind(key, value, Math.floor(Date.now() / 1000))
          .run(),
      );
    },
  };
}
