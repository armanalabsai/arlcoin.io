// Which validators are running now. A validator posts a signed "online" note every few minutes
// (arl-verifier start does); the list of those seen lately is what a client reads before naming a
// committee, so a validator that is switched off is simply not named.
//
//   POST /api/v1/validators/online   { evaluator, at, signature }   signed by the validator key
//   GET  /api/v1/validators/online   validators seen in the last ONLINE_WINDOW_SECONDS
//
// The note carries no claim beyond "this key was running at this time". It is stored only for a
// signer staked on the evaluator, and it changes nothing on chain: accepting a job, the bond and
// the vote are the validator's own transactions as before.

import { getAddress, isAddress, isHex, recoverTypedDataAddress, type Address } from "viem";

import { BASE_MAINNET_TASK_DEPLOYMENTS } from "../../protocol/src/index.ts";
import { MIN_POSTING_STAKE, type D1Like, type StakeReader } from "./queue.ts";
import { toJson } from "./server.ts";

export const PRESENCE_PATH = /^\/api\/v1\/validators\/online\/?$/;

/** A validator counts as online for this long after its last note. */
export const ONLINE_WINDOW_SECONDS = 15 * 60;
/** A note's time may differ from the server's by at most this. */
export const MAX_CLOCK_SKEW_SECONDS = 5 * 60;
/** How often `arl-verifier start` posts a note. */
export const PRESENCE_INTERVAL_SECONDS = 5 * 60;
const MAX_BODY = 2 * 1024;

export const PRESENCE_TYPES = {
  Online: [
    { name: "evaluator", type: "address" },
    { name: "at", type: "uint256" },
  ],
} as const;

export const presenceDomain = (chainId = 8453) =>
  ({ name: "ARL validator presence", version: "1", chainId }) as const;

export interface PresenceRow {
  evaluator: Address;
  validator: Address;
  seenAt: number;
}

export interface PresenceStore {
  put(row: PresenceRow): Promise<void>;
  /** Validators seen at or after `since`, most recent first. */
  listSince(since: number): Promise<PresenceRow[]>;
}

const HEADERS = {
  "content-type": "application/json; charset=utf-8",
  "access-control-allow-origin": "*",
  "cache-control": "no-store",
};
const reply = (status: number, body: unknown) =>
  new Response(`${toJson(body)}\n`, { status, headers: HEADERS });

const EVALUATORS = Object.entries(BASE_MAINNET_TASK_DEPLOYMENTS).map(([token, d]) => ({
  token,
  evaluator: d.evaluator,
}));
const tokenOf = (evaluator: Address) =>
  EVALUATORS.find((e) => e.evaluator.toLowerCase() === evaluator.toLowerCase())?.token;

/** Answers /api/v1/validators/online. */
export async function handlePresence(
  request: Request,
  store: PresenceStore,
  options: { now?: number; readStake?: StakeReader } = {},
): Promise<Response> {
  const now = options.now ?? Math.floor(Date.now() / 1000);
  if (request.method === "GET") {
    const rows = await store.listSince(now - ONLINE_WINDOW_SECONDS);
    return reply(200, {
      windowSeconds: ONLINE_WINDOW_SECONDS,
      now,
      validators: rows.map((r) => ({
        validator: r.validator,
        evaluator: r.evaluator,
        token: tokenOf(r.evaluator),
        lastSeen: r.seenAt,
      })),
    });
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
  const { evaluator, at, signature } = body;
  if (typeof evaluator !== "string" || !isAddress(evaluator) || tokenOf(evaluator) === undefined) {
    return reply(400, { error: "evaluator is not a verified evaluator on Base Mainnet" });
  }
  if (typeof at !== "number" || !Number.isSafeInteger(at)) {
    return reply(400, { error: "at is the time of the note, in unix seconds" });
  }
  if (Math.abs(now - at) > MAX_CLOCK_SKEW_SECONDS) {
    return reply(400, { error: "the note is too old or from the future; check the clock" });
  }
  if (typeof signature !== "string" || !isHex(signature) || signature.length !== 132) {
    return reply(400, { error: "signature is the validator's 65-byte signature" });
  }
  let validator: Address;
  try {
    validator = await recoverTypedDataAddress({
      domain: presenceDomain(),
      types: PRESENCE_TYPES,
      primaryType: "Online",
      message: { evaluator: getAddress(evaluator), at: BigInt(at) },
      signature: signature,
    });
  } catch {
    return reply(400, { error: "the signature is not valid" });
  }
  if (options.readStake) {
    const stake = await options.readStake(getAddress(evaluator), validator);
    if (stake < MIN_POSTING_STAKE) {
      return reply(403, { error: "the signer has not staked on this evaluator" });
    }
  }
  await store.put({ evaluator: getAddress(evaluator), validator, seenAt: now });
  return reply(200, { stored: true, validator, lastSeen: now });
}

interface Row {
  evaluator: string;
  validator: string;
  seen_at: number;
}

/** Presence on the D1 database `arl-verification` (db/verification/0005_presence.sql). */
export function d1PresenceStore(db: D1Like): PresenceStore {
  return {
    async put(row) {
      await db
        .prepare(
          "INSERT INTO presence (evaluator, validator, seen_at) VALUES (?, ?, ?) " +
            "ON CONFLICT (evaluator, validator) DO UPDATE SET seen_at = excluded.seen_at",
        )
        .bind(row.evaluator.toLowerCase(), row.validator.toLowerCase(), row.seenAt)
        .run();
    },
    async listSince(since) {
      const { results } = await db
        .prepare(
          "SELECT evaluator, validator, seen_at FROM presence WHERE seen_at >= ? " +
            "ORDER BY seen_at DESC LIMIT 200",
        )
        .bind(since)
        .all();
      return (results as Row[]).map((r) => ({
        evaluator: getAddress(r.evaluator),
        validator: getAddress(r.validator),
        seenAt: r.seen_at,
      }));
    },
  };
}

export function memoryPresenceStore(): PresenceStore {
  const rows = new Map<string, PresenceRow>();
  return {
    put(row) {
      rows.set(`${row.evaluator}:${row.validator}`.toLowerCase(), row);
      return Promise.resolve();
    },
    listSince(since) {
      return Promise.resolve(
        [...rows.values()].filter((r) => r.seenAt >= since).sort((a, b) => b.seenAt - a.seenAt),
      );
    },
  };
}
