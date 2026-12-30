// Proof that a drawing existed at a time. The sender's device computes the SHA-256 digest of the
// file and posts only the digest, with a name the sender chooses; the file never leaves the
// device. Whoever later holds the same file computes the same digest and reads when it was first
// recorded. A file changed by one byte has another digest and no record.
//
//   POST /api/v1/drawings            { digest, label? }   records the digest if it is new
//   GET  /api/v1/drawings/<digest>   the record, or 404
//
// The first record of a digest stands: posting it again changes neither the time nor the name.
// The name is what the sender wrote, not a checked identity. Nothing is sent on chain.

import type { D1Like } from "./queue.ts";
import { toJson } from "./server.ts";

export const DRAWINGS_PATH = /^\/api\/v1\/drawings(\/[^/]*)?\/?$/;

/** The longest name a record carries. */
export const MAX_LABEL = 80;
/** New records one source may add in 24 hours. */
export const DAILY_RECORDS_PER_SOURCE = 50;
const MAX_BODY = 1024;
const DIGEST = /^0x[0-9a-f]{64}$/;

export interface DrawingRow {
  digest: string;
  label: string;
  recordedAt: number;
  source: string;
}

export interface DrawingStore {
  get(digest: string): Promise<DrawingRow | undefined>;
  /** Stores the row unless the digest is already there. */
  putIfNew(row: DrawingRow): Promise<void>;
  /** Records `source` added at or after `since`. */
  countSince(source: string, since: number): Promise<number>;
}

const HEADERS = {
  "content-type": "application/json; charset=utf-8",
  "access-control-allow-origin": "*",
  "cache-control": "no-store",
};
const reply = (status: number, body: unknown) =>
  new Response(`${toJson(body)}\n`, { status, headers: HEADERS });

const shown = (row: DrawingRow) => ({
  digest: row.digest,
  recordedAt: row.recordedAt,
  label: row.label,
});

/** A name as it is stored: line breaks become spaces, other control characters go. */
function cleanLabel(label: string): string {
  return label
    .replace(/[\r\n\t]+/g, " ")
    .replace(/\p{Cc}/gu, "")
    .trim();
}

/** Answers /api/v1/drawings. `source` stands for the caller, for the daily limit. */
export async function handleDrawings(
  request: Request,
  store: DrawingStore,
  options: { now?: number; source: string },
): Promise<Response> {
  if (request.method === "OPTIONS") {
    // A page on another site (the drawing program itself) asks before it sends JSON.
    return new Response(null, {
      status: 204,
      headers: {
        "access-control-allow-origin": "*",
        "access-control-allow-methods": "GET, POST, OPTIONS",
        "access-control-allow-headers": "content-type",
        "access-control-max-age": "86400",
      },
    });
  }
  const now = options.now ?? Math.floor(Date.now() / 1000);
  if (request.method === "GET") {
    const digest = (new URL(request.url).pathname.split("/")[4] ?? "").toLowerCase();
    if (!DIGEST.test(digest)) {
      return reply(400, { error: "the path ends with the SHA-256 digest, 0x and 64 hex digits" });
    }
    const row = await store.get(digest);
    return row ? reply(200, shown(row)) : reply(404, { digest, recorded: false });
  }
  if (request.method !== "POST") return reply(405, { error: "use GET or POST" });

  const text = await request.text();
  if (new TextEncoder().encode(text).length > MAX_BODY) {
    return reply(413, { error: "the body is too large" });
  }
  let body: Record<string, unknown>;
  try {
    body = JSON.parse(text) as Record<string, unknown>;
  } catch {
    return reply(400, { error: "the body is not JSON" });
  }
  const digest = typeof body.digest === "string" ? body.digest.toLowerCase() : "";
  if (!DIGEST.test(digest)) {
    return reply(400, { error: "digest is the file's SHA-256, 0x and 64 hex digits" });
  }
  if (body.label !== undefined && typeof body.label !== "string") {
    return reply(400, { error: "label is text" });
  }
  const label = cleanLabel(body.label ?? "");
  if (label.length > MAX_LABEL) {
    return reply(400, { error: `label is at most ${MAX_LABEL} characters` });
  }

  const existing = await store.get(digest);
  if (existing) return reply(200, { recorded: false, ...shown(existing) });
  if ((await store.countSince(options.source, now - 86_400)) >= DAILY_RECORDS_PER_SOURCE) {
    return reply(429, { error: "the daily number of new records from here is reached" });
  }
  await store.putIfNew({ digest, label, recordedAt: now, source: options.source });
  const stored = (await store.get(digest)) ?? { digest, label, recordedAt: now, source: "" };
  return reply(201, { recorded: true, ...shown(stored) });
}

/** What stands for a caller in the daily limit: a short digest of its address, not the address. */
export async function drawingSource(address: string): Promise<string> {
  const bytes = new TextEncoder().encode(`arl-drawing:${address}`);
  const hash = new Uint8Array(await crypto.subtle.digest("SHA-256", bytes));
  return [...hash.slice(0, 8)].map((b) => b.toString(16).padStart(2, "0")).join("");
}

interface Row {
  digest: string;
  label: string;
  recorded_at: number;
  source: string;
}

/** Drawing proofs on the D1 database `arl-verification` (db/verification/0016_drawings.sql). */
export function d1DrawingStore(db: D1Like): DrawingStore {
  return {
    async get(digest) {
      const { results } = await db
        .prepare("SELECT digest, label, recorded_at, source FROM drawings WHERE digest = ?")
        .bind(digest)
        .all();
      const r = (results as Row[])[0];
      return r && { digest: r.digest, label: r.label, recordedAt: r.recorded_at, source: r.source };
    },
    async putIfNew(row) {
      await db
        .prepare(
          "INSERT INTO drawings (digest, label, recorded_at, source) VALUES (?, ?, ?, ?) " +
            "ON CONFLICT (digest) DO NOTHING",
        )
        .bind(row.digest, row.label, row.recordedAt, row.source)
        .run();
    },
    async countSince(source, since) {
      const { results } = await db
        .prepare("SELECT COUNT(*) AS n FROM drawings WHERE source = ? AND recorded_at >= ?")
        .bind(source, since)
        .all();
      return (results as { n: number }[])[0]?.n ?? 0;
    },
  };
}

export function memoryDrawingStore(): DrawingStore {
  const rows = new Map<string, DrawingRow>();
  return {
    get: (digest) => Promise.resolve(rows.get(digest)),
    putIfNew(row) {
      if (!rows.has(row.digest)) rows.set(row.digest, row);
      return Promise.resolve();
    },
    countSince: (source, since) =>
      Promise.resolve(
        [...rows.values()].filter((r) => r.source === source && r.recordedAt >= since).length,
      ),
  };
}
