import { strict as assert } from "node:assert";
import { describe, it } from "node:test";

import { logIndex } from "../src/logIndex.ts";
import type { D1Like } from "../src/queue.ts";

function edgeCache() {
  const m = new Map<string, string>();
  return {
    m,
    match: (k: string) => Promise.resolve(m.get(k)),
    put: (k: string, v: string) => {
      m.set(k, v);
      return Promise.resolve();
    },
  };
}

/** A D1 stand-in holding log_cache rows; counts queries; can be made to fail. */
function d1() {
  const rows = new Map<string, string>();
  const state = { queries: 0, fail: false };
  const db: D1Like = {
    prepare: (sql: string) => ({
      bind: (...v: unknown[]) => {
        const go = <T>(f: () => T): Promise<T> => {
          state.queries += 1;
          return state.fail ? Promise.reject(new Error("d1 down")) : Promise.resolve(f());
        };
        return {
          first: () =>
            go(() => {
              if (sql.includes("FROM snapshots")) {
                const body = rows.get("snapshot:log-seed");
                return body === undefined ? null : { body };
              }
              const value = rows.get(v[0] as string);
              return value === undefined ? null : { value };
            }),
          all: () => go(() => ({ results: [] })),
          run: () =>
            go(() => {
              if (sql.startsWith("INSERT")) rows.set(v[0] as string, v[1] as string);
              return { meta: { changes: 1 } };
            }),
        };
      },
    }),
  };
  return { db, rows, state };
}

describe("log index", () => {
  it("writes to both tiers and lets a cold location start from D1", async () => {
    const { db, rows } = d1();
    const warm = logIndex(edgeCache());
    warm.bind(db);
    await warm.put("scan:1", "[1,2,3]");
    assert.equal(rows.get("scan:1"), "[1,2,3]");

    const coldEdge = edgeCache();
    const cold = logIndex(coldEdge);
    cold.bind(db);
    assert.equal(await cold.match("scan:1"), "[1,2,3]");
    // The hit is copied into the cold location's edge cache.
    assert.equal(coldEdge.m.get("scan:1"), "[1,2,3]");
    assert.equal(await cold.match("missing"), undefined);
  });

  it("stays inside the query budget and treats a failing D1 as a miss", async () => {
    const { db, state } = d1();
    const idx = logIndex(edgeCache(), 3);
    idx.bind(db);
    for (let i = 0; i < 10; i++) await idx.match(`k${String(i)}`);
    assert.equal(state.queries, 3);
    idx.bind(db);
    state.fail = true;
    assert.equal(await idx.match("k"), undefined);
    await idx.put("k", "v");
    const noDb = logIndex(edgeCache());
    noDb.bind(undefined);
    await noDb.put("a", "b");
    assert.equal(await noDb.match("a"), "b");
  });

  it("reads the published history snapshot from D1 and refuses a malformed one", async () => {
    const { db, rows } = d1();
    const idx = logIndex(edgeCache());
    idx.bind(db);
    assert.equal(await idx.snapshot(), undefined);
    rows.set("snapshot:log-seed", JSON.stringify({ a: '{"from":"1","to":"9","logs":[]}' }));
    assert.deepEqual(await idx.snapshot(), { a: '{"from":"1","to":"9","logs":[]}' });
    rows.set("snapshot:log-seed", "[1,2]");
    assert.equal(await idx.snapshot(), undefined);
    rows.set("snapshot:log-seed", '{"a":1}');
    assert.equal(await idx.snapshot(), undefined);
  });
});
