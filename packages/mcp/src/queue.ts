// Verification request queue (arl-attestation/1): a platform posts a request once, staked ARL
// validators pick it up, re-run the task and post their signed verdicts back, and the platform
// reads them and decides with /api/v1/verdicts/check (or checkVerdict in the SDKs). ARL holds no
// money here either; the queue only carries requests and signatures.
//
//   POST /api/v1/requests                       body: { requestId, spec, deliverable, token? }
//   GET  /api/v1/requests                       open requests, newest first (for validators)
//   GET  /api/v1/requests/{requestId}           the request and every signature posted for it
//   POST /api/v1/requests/{requestId}/signatures body: one signed verdict
//
// A signature is stored only when it is well formed, signed by the address it names, for the
// request's id and deliverable, on Base Mainnet and for the evaluator of the request's token.
// Whether its signer has enough stake is decided when the verdict is checked, at the block read
// then. A request is open for 7 days; one signature per signer is kept (the newest).

import type { Address, Hex } from "viem";

import {
  AttestationError,
  BASE_MAINNET_TASK_DEPLOYMENTS,
  checkSignature,
  parseSignedVerdict,
} from "../../protocol/src/index.ts";
import { toJson } from "./server.ts";

export const QUEUE_PATH = /^\/api\/v1\/requests(?:\/(0x[0-9a-fA-F]{64})(\/signatures)?)?$/;

/** How long a request stays open. */
export const REQUEST_TTL_SECONDS = 7 * 24 * 3600;
/** Open requests the queue holds at once; a new one is refused beyond it. */
export const MAX_OPEN_REQUESTS = 500;
/** Signatures kept per request. */
export const MAX_SIGNATURES = 64;
/** Largest request body, in bytes (the spec travels in it). */
export const MAX_QUEUE_BODY = 32 * 1024;

export type QueueToken = "ARL" | "USDC";

export interface QueuedRequest {
  requestId: Hex;
  /** The arl-task/1 re-execution spec, as the platform sent it. */
  spec: unknown;
  deliverable: Hex;
  token: QueueToken;
  createdAt: number;
  expiresAt: number;
}

export interface StoredSignature {
  signer: Address;
  /** The signed verdict as posted (arl-attestation/1 JSON). */
  verdict: unknown;
  postedAt: number;
}

/** Where the queue keeps its rows: a D1 database in production, memory in tests. */
export interface QueueStore {
  countOpen(now: number): Promise<number>;
  insertRequest(r: QueuedRequest): Promise<boolean>;
  getRequest(requestId: Hex): Promise<QueuedRequest | undefined>;
  listOpen(now: number, limit: number): Promise<(QueuedRequest & { signatures: number })[]>;
  putSignature(requestId: Hex, s: StoredSignature): Promise<void>;
  countSignatures(requestId: Hex): Promise<number>;
  hasSignature(requestId: Hex, signer: Address): Promise<boolean>;
  listSignatures(requestId: Hex): Promise<StoredSignature[]>;
}

const HEADERS = {
  "content-type": "application/json; charset=utf-8",
  "access-control-allow-origin": "*",
  "x-content-type-options": "nosniff",
  "cache-control": "no-store",
};

const reply = (status: number, body: unknown) =>
  new Response(`${toJson(body)}\n`, { status, headers: HEADERS });

const BYTES32 = /^0x[0-9a-fA-F]{64}$/;

async function readBody(request: Request): Promise<Record<string, unknown>> {
  const text = await request.text();
  if (new TextEncoder().encode(text).length > MAX_QUEUE_BODY) {
    throw new QueueError(413, `the body is larger than ${String(MAX_QUEUE_BODY)} bytes`);
  }
  let value: unknown;
  try {
    value = JSON.parse(text);
  } catch {
    throw new QueueError(400, "the body is not JSON");
  }
  if (typeof value !== "object" || value === null || Array.isArray(value)) {
    throw new QueueError(400, "the body must be a JSON object");
  }
  return value as Record<string, unknown>;
}

class QueueError extends Error {
  readonly status: number;
  constructor(status: number, message: string) {
    super(message);
    this.status = status;
  }
}

const view = (r: QueuedRequest) => ({
  requestId: r.requestId,
  spec: r.spec,
  deliverable: r.deliverable,
  token: r.token,
  evaluator: BASE_MAINNET_TASK_DEPLOYMENTS[r.token].evaluator,
  chainId: 8453,
  createdAt: r.createdAt,
  expiresAt: r.expiresAt,
});

/** Answers a /api/v1/requests route. `now` is unix seconds. */
export async function handleQueue(
  request: Request,
  store: QueueStore,
  now: number = Math.floor(Date.now() / 1000),
): Promise<Response> {
  const m = QUEUE_PATH.exec(new URL(request.url).pathname);
  if (!m) return reply(404, { error: "not found" });
  const requestId = m[1]?.toLowerCase() as Hex | undefined;
  const signatures = m[2] !== undefined;
  try {
    if (!requestId) {
      if (request.method === "GET") {
        const open = await store.listOpen(now, 50);
        return reply(200, {
          requests: open.map((r) => ({ ...view(r), signatures: r.signatures })),
        });
      }
      if (request.method === "POST") return await openRequest(request, store, now);
      return reply(405, { error: "use GET or POST" });
    }
    if (!signatures) {
      if (request.method !== "GET") return reply(405, { error: "use GET" });
      const r = await store.getRequest(requestId);
      if (!r) return reply(404, { error: "no such request" });
      const sigs = await store.listSignatures(requestId);
      return reply(200, {
        ...view(r),
        open: r.expiresAt > now,
        signatures: sigs.map((s) => s.verdict),
        check:
          "POST /api/v1/verdicts/check with these signatures, the requestId, your specHash and the deliverable",
      });
    }
    if (request.method !== "POST") return reply(405, { error: "use POST" });
    return await addSignature(request, store, requestId, now);
  } catch (e) {
    if (e instanceof QueueError) return reply(e.status, { error: e.message });
    throw e;
  }
}

async function openRequest(request: Request, store: QueueStore, now: number): Promise<Response> {
  const b = await readBody(request);
  const requestId = b.requestId;
  const deliverable = b.deliverable;
  if (typeof requestId !== "string" || !BYTES32.test(requestId)) {
    throw new QueueError(400, "requestId must be 32 bytes of hex (0x + 64 characters)");
  }
  if (typeof deliverable !== "string" || !BYTES32.test(deliverable)) {
    throw new QueueError(400, "deliverable must be 32 bytes of hex (0x + 64 characters)");
  }
  const token = b.token ?? "ARL";
  if (token !== "ARL" && token !== "USDC") throw new QueueError(400, "token must be ARL or USDC");
  const spec = b.spec;
  if (typeof spec !== "object" || spec === null || Array.isArray(spec)) {
    throw new QueueError(400, "spec must be the arl-task/1 re-execution spec object");
  }
  if ((await store.countOpen(now)) >= MAX_OPEN_REQUESTS) {
    throw new QueueError(503, "the queue is full, ask again later");
  }
  const r: QueuedRequest = {
    requestId: requestId.toLowerCase() as Hex,
    spec,
    deliverable: deliverable.toLowerCase() as Hex,
    token,
    createdAt: now,
    expiresAt: now + REQUEST_TTL_SECONDS,
  };
  if (!(await store.insertRequest(r))) {
    throw new QueueError(409, "a request with this requestId exists; pick a new requestId");
  }
  return reply(201, view(r));
}

async function addSignature(
  request: Request,
  store: QueueStore,
  requestId: Hex,
  now: number,
): Promise<Response> {
  const r = await store.getRequest(requestId);
  if (!r) throw new QueueError(404, "no such request");
  if (r.expiresAt <= now) throw new QueueError(410, "the request has closed");
  const raw = await readBody(request);
  let signed;
  try {
    signed = parseSignedVerdict(raw);
  } catch (e) {
    if (e instanceof AttestationError) throw new QueueError(400, e.message);
    throw e;
  }
  const evaluator = BASE_MAINNET_TASK_DEPLOYMENTS[r.token].evaluator;
  if (signed.chainId !== 8453 || signed.evaluator.toLowerCase() !== evaluator.toLowerCase()) {
    throw new QueueError(
      400,
      `the verdict must be signed for chain 8453 and evaluator ${evaluator}`,
    );
  }
  if (
    signed.verdict.requestId.toLowerCase() !== requestId ||
    signed.verdict.deliverable.toLowerCase() !== r.deliverable
  ) {
    throw new QueueError(400, "the verdict is about another request or deliverable");
  }
  if (!(await checkSignature(signed)))
    throw new QueueError(400, "the signature does not match the signer");
  const signer = signed.signer.toLowerCase() as Address;
  if (
    !(await store.hasSignature(requestId, signer)) &&
    (await store.countSignatures(requestId)) >= MAX_SIGNATURES
  ) {
    throw new QueueError(409, `the request already holds ${String(MAX_SIGNATURES)} signatures`);
  }
  // Stored as JSON-safe values: issuedAt as a decimal string.
  const verdict = {
    ...signed,
    verdict: { ...signed.verdict, issuedAt: signed.verdict.issuedAt.toString() },
  };
  await store.putSignature(requestId, { signer, verdict, postedAt: now });
  return reply(200, { stored: true, requestId, signer });
}

/** The parts of a Cloudflare D1 binding the queue uses. */
export interface D1Like {
  prepare(sql: string): {
    bind(...values: unknown[]): {
      first(): Promise<unknown>;
      all(): Promise<{ results: unknown[] }>;
      run(): Promise<{ meta: { changes: number } }>;
    };
  };
}

interface RequestRow {
  request_id: string;
  spec: string;
  deliverable: string;
  token: string;
  created_at: number;
  expires_at: number;
  signatures?: number;
}

const fromRow = (row: RequestRow): QueuedRequest => ({
  requestId: row.request_id as Hex,
  spec: JSON.parse(row.spec) as unknown,
  deliverable: row.deliverable as Hex,
  token: row.token === "USDC" ? "USDC" : "ARL",
  createdAt: row.created_at,
  expiresAt: row.expires_at,
});

/** The queue on the D1 database `arl-verification` (schema in db/verification/). */
export function d1Store(db: D1Like): QueueStore {
  return {
    async countOpen(now) {
      const row = (await db
        .prepare("SELECT COUNT(*) AS n FROM requests WHERE expires_at > ?")
        .bind(now)
        .first()) as { n: number } | null;
      return row?.n ?? 0;
    },
    async insertRequest(r) {
      const res = await db
        .prepare(
          "INSERT OR IGNORE INTO requests (request_id, spec, deliverable, token, created_at, expires_at) VALUES (?, ?, ?, ?, ?, ?)",
        )
        .bind(r.requestId, JSON.stringify(r.spec), r.deliverable, r.token, r.createdAt, r.expiresAt)
        .run();
      return res.meta.changes > 0;
    },
    async getRequest(requestId) {
      const row = (await db
        .prepare("SELECT * FROM requests WHERE request_id = ?")
        .bind(requestId)
        .first()) as RequestRow | null;
      return row ? fromRow(row) : undefined;
    },
    async listOpen(now, limit) {
      const { results } = (await db
        .prepare(
          "SELECT r.*, (SELECT COUNT(*) FROM signatures s WHERE s.request_id = r.request_id) AS signatures FROM requests r WHERE r.expires_at > ? ORDER BY r.created_at DESC LIMIT ?",
        )
        .bind(now, limit)
        .all()) as { results: RequestRow[] };
      return results.map((row) => ({ ...fromRow(row), signatures: row.signatures ?? 0 }));
    },
    async putSignature(requestId, s) {
      await db
        .prepare(
          "INSERT INTO signatures (request_id, signer, verdict, posted_at) VALUES (?, ?, ?, ?) ON CONFLICT (request_id, signer) DO UPDATE SET verdict = excluded.verdict, posted_at = excluded.posted_at",
        )
        .bind(requestId, s.signer, JSON.stringify(s.verdict), s.postedAt)
        .run();
    },
    async countSignatures(requestId) {
      const row = (await db
        .prepare("SELECT COUNT(*) AS n FROM signatures WHERE request_id = ?")
        .bind(requestId)
        .first()) as { n: number } | null;
      return row?.n ?? 0;
    },
    async hasSignature(requestId, signer) {
      const row = await db
        .prepare("SELECT 1 AS x FROM signatures WHERE request_id = ? AND signer = ?")
        .bind(requestId, signer)
        .first();
      return row !== null;
    },
    async listSignatures(requestId) {
      const { results } = (await db
        .prepare(
          "SELECT signer, verdict, posted_at FROM signatures WHERE request_id = ? ORDER BY posted_at",
        )
        .bind(requestId)
        .all()) as { results: { signer: string; verdict: string; posted_at: number }[] };
      return results.map((row) => ({
        signer: row.signer as Address,
        verdict: JSON.parse(row.verdict) as unknown,
        postedAt: row.posted_at,
      }));
    },
  };
}

/** The queue in memory, for tests and local runs. */
export function memoryStore(): QueueStore {
  const requests = new Map<string, QueuedRequest>();
  const sigs = new Map<string, Map<string, StoredSignature>>();
  return {
    countOpen: (now) =>
      Promise.resolve([...requests.values()].filter((r) => r.expiresAt > now).length),
    insertRequest(r) {
      if (requests.has(r.requestId)) return Promise.resolve(false);
      requests.set(r.requestId, r);
      return Promise.resolve(true);
    },
    getRequest: (id) => Promise.resolve(requests.get(id)),
    listOpen: (now, limit) =>
      Promise.resolve(
        [...requests.values()]
          .filter((r) => r.expiresAt > now)
          .sort((a, b) => b.createdAt - a.createdAt)
          .slice(0, limit)
          .map((r) => ({ ...r, signatures: sigs.get(r.requestId)?.size ?? 0 })),
      ),
    putSignature(id, s) {
      const m = sigs.get(id) ?? new Map<string, StoredSignature>();
      m.set(s.signer, s);
      sigs.set(id, m);
      return Promise.resolve();
    },
    countSignatures: (id) => Promise.resolve(sigs.get(id)?.size ?? 0),
    hasSignature: (id, signer) => Promise.resolve(sigs.get(id)?.has(signer) ?? false),
    listSignatures: (id) => Promise.resolve([...(sigs.get(id)?.values() ?? [])]),
  };
}
