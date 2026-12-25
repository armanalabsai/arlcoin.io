// Who runs each validator. The contract and the queue see addresses only, so one person with five
// addresses looks like five validators. A validator states who operates it and on which network in
// a note signed by its own key; the independence report groups validators by that statement.
//
//   POST /api/v1/validators/operator      { operator, network, url, at, signature }
//   GET  /api/v1/validators/operator      every validator's current statement
//   GET  /api/v1/validators/independence  operators, their share of signatures, and four criteria
//
// A statement is the validator's own word, not proof: the report says so, and it counts every
// validator without a statement as one operator on one network, so that saying nothing never makes
// the set look more independent than it is.

import { getAddress, isHex, recoverTypedDataAddress, type Address } from "viem";

import { BASE_MAINNET_TASK_DEPLOYMENTS } from "../../protocol/src/index.ts";
import { MAX_CLOCK_SKEW_SECONDS, ONLINE_WINDOW_SECONDS } from "./presence.ts";
import { MIN_POSTING_STAKE, type D1Like, type StakeReader } from "./queue.ts";
import { toJson } from "./server.ts";

export const OPERATOR_PATH = /^\/api\/v1\/validators\/(operator|independence)\/?$/;

/** The report looks at signatures posted in this many days. */
export const INDEPENDENCE_WINDOW_DAYS = 30;
/** What "independent" means here: all four must hold. */
export const INDEPENDENCE_CRITERIA = {
  /** At least this many distinct operators. */
  operators: 5,
  /** No operator posts more than this share of the signatures in the window. */
  largestShare: 1 / 3,
  /** Validators on at least this many distinct networks. */
  networks: 3,
  /** An approval needs signatures from at least this many distinct operators. */
  operatorsPerApproval: 2,
} as const;
const NOT_STATED = "not stated";
const MAX_BODY = 2 * 1024;
const NAME = /^[\p{L}\p{N}][\p{L}\p{N} .,&'()/_-]{1,59}$/u;

export const OPERATOR_TYPES = {
  Operator: [
    { name: "operator", type: "string" },
    { name: "network", type: "string" },
    { name: "url", type: "string" },
    { name: "at", type: "uint256" },
  ],
} as const;

export const operatorDomain = (chainId = 8453) =>
  ({ name: "ARL validator operator", version: "1", chainId }) as const;

export interface OperatorRow {
  validator: Address;
  operator: string;
  network: string;
  url?: string;
  declaredAt: number;
}

export interface OperatorStore {
  /** Replaces the validator's earlier statement. */
  put(row: OperatorRow): Promise<void>;
  list(): Promise<OperatorRow[]>;
}

export interface Activity {
  /** Signatures each signer posted to the queue in the window. */
  signatures: { signer: Address; count: number }[];
  /** Validators whose "online" note is fresh. */
  online: { validator: Address; seenAt: number }[];
}

export interface IndependenceInput extends Activity {
  now: number;
  statements: OperatorRow[];
  /** The team's validators count as one operator whether or not they posted a statement. */
  team?: { operator: string; validators: readonly Address[] };
  /** Whether the queue already requires distinct operators for an approval. */
  distinctOperatorRule?: boolean;
}

const key = (name: string) => name.trim().replace(/\s+/g, " ").toLowerCase();
const round = (n: number) => Math.round(n * 10_000) / 10_000;

/**
 * The operator of each signer, as a key to compare: its stated operator, the team's name for a
 * team validator, and one shared key for every signer that stated nothing.
 */
export function operatorKeys(
  signers: readonly Address[],
  known: Pick<IndependenceInput, "statements" | "team">,
): string[] {
  const stated = new Map(known.statements.map((s) => [s.validator.toLowerCase(), s.operator]));
  const team = new Set((known.team?.validators ?? []).map((a) => a.toLowerCase()));
  return signers.map((signer) => {
    const a = signer.toLowerCase();
    return key(stated.get(a) ?? (team.has(a) && known.team ? known.team.operator : NOT_STATED));
  });
}

/** Reads the statements once and answers `operatorKeys` for the queue. */
export function operatorReader(store: OperatorStore, team?: IndependenceInput["team"]) {
  return async (signers: Address[]): Promise<string[]> =>
    operatorKeys(signers, { statements: await statementsOf(store), ...(team ? { team } : {}) });
}

/** Groups the active validators by operator and checks the four criteria. */
export function independenceReport(input: IndependenceInput) {
  const stated = new Map(input.statements.map((s) => [s.validator.toLowerCase(), s]));
  const team = new Set((input.team?.validators ?? []).map((a) => a.toLowerCase()));
  const signed = new Map(input.signatures.map((s) => [s.signer.toLowerCase(), s.count]));
  const seen = new Map(input.online.map((o) => [o.validator.toLowerCase(), o.seenAt]));
  // Only validators that sign or are online count: a statement alone, left behind by an address
  // that staked once, must not add an operator.
  const addresses = [...new Set([...signed.keys(), ...seen.keys()])].sort();

  const validators = addresses.map((a) => {
    const s = stated.get(a);
    const lastSeen = seen.get(a);
    return {
      validator: getAddress(a),
      operator:
        s?.operator.trim().replace(/\s+/g, " ") ??
        (team.has(a) && input.team ? input.team.operator : NOT_STATED),
      network: s?.network.trim().replace(/\s+/g, " ") ?? NOT_STATED,
      stated: s !== undefined,
      signatures: signed.get(a) ?? 0,
      online: lastSeen !== undefined,
      ...(lastSeen !== undefined ? { lastSeen } : {}),
    };
  });

  const total = validators.reduce((n, v) => n + v.signatures, 0);
  const groups = new Map<string, { operator: string; validators: number; signatures: number }>();
  for (const v of validators) {
    const g = groups.get(key(v.operator)) ?? { operator: v.operator, validators: 0, signatures: 0 };
    g.validators += 1;
    g.signatures += v.signatures;
    groups.set(key(v.operator), g);
  }
  const operators = [...groups.values()]
    .map((g) => ({ ...g, share: total > 0 ? round(g.signatures / total) : null }))
    .sort((a, b) => b.signatures - a.signatures || a.operator.localeCompare(b.operator));
  const networks = new Set(validators.map((v) => key(v.network))).size;
  const largest = total > 0 ? Math.max(...operators.map((o) => o.signatures)) / total : null;
  const rule = input.distinctOperatorRule === true;

  const criteria = {
    operators: {
      value: operators.length,
      required: INDEPENDENCE_CRITERIA.operators,
      met: operators.length >= INDEPENDENCE_CRITERIA.operators,
    },
    largestShare: {
      value: largest === null ? null : round(largest),
      limit: round(INDEPENDENCE_CRITERIA.largestShare),
      met: largest !== null && largest <= INDEPENDENCE_CRITERIA.largestShare,
    },
    networks: {
      value: networks,
      required: INDEPENDENCE_CRITERIA.networks,
      met: networks >= INDEPENDENCE_CRITERIA.networks,
    },
    distinctOperatorRule: {
      enforced: rule,
      required: INDEPENDENCE_CRITERIA.operatorsPerApproval,
      met: rule,
    },
  };
  return {
    version: "arl-independence/1",
    now: input.now,
    windowDays: INDEPENDENCE_WINDOW_DAYS,
    independent: Object.values(criteria).every((c) => c.met),
    criteria,
    operators,
    validators,
    note: "Operator and network are each validator's own signed statement, not proof. Validators without a statement are counted together as one operator on one network.",
  };
}

const HEADERS = {
  "content-type": "application/json; charset=utf-8",
  "access-control-allow-origin": "*",
  "cache-control": "no-store",
};
const reply = (status: number, body: unknown) =>
  new Response(`${toJson(body)}\n`, { status, headers: HEADERS });

const EVALUATORS = Object.values(BASE_MAINNET_TASK_DEPLOYMENTS).map((d) => d.evaluator);

/** A database that does not have the operators table yet (before 0015_operators.sql). */
const tableMissing = (error: unknown) =>
  error instanceof Error && error.message.includes("no such table: operators");
/** The statements, or none while the table does not exist; any other failure is passed on. */
async function statementsOf(store: OperatorStore): Promise<OperatorRow[]> {
  try {
    return await store.list();
  } catch (error) {
    if (tableMissing(error)) return [];
    throw error;
  }
}

export interface OperatorOptions {
  now?: number;
  readStake?: StakeReader;
  /** Signatures in the window and fresh "online" notes, for the independence report. */
  activity?: (since: number, onlineSince: number) => Promise<Activity>;
  team?: { operator: string; validators: readonly Address[] };
  distinctOperatorRule?: boolean;
}

/** Answers /api/v1/validators/operator and /api/v1/validators/independence. */
export async function handleOperators(
  request: Request,
  store: OperatorStore,
  options: OperatorOptions = {},
): Promise<Response> {
  const now = options.now ?? Math.floor(Date.now() / 1000);
  const which = OPERATOR_PATH.exec(new URL(request.url).pathname)?.[1];

  if (which === "independence") {
    if (request.method !== "GET") return reply(405, { error: "use GET" });
    const activity = (await options.activity?.(
      now - INDEPENDENCE_WINDOW_DAYS * 86_400,
      now - ONLINE_WINDOW_SECONDS,
    )) ?? { signatures: [], online: [] };
    return reply(
      200,
      independenceReport({
        now,
        statements: await statementsOf(store),
        ...activity,
        ...(options.team ? { team: options.team } : {}),
        ...(options.distinctOperatorRule ? { distinctOperatorRule: true } : {}),
      }),
    );
  }

  if (request.method === "GET") {
    const rows = await statementsOf(store);
    return reply(200, {
      operators: rows,
      note: "Each row is the validator's own signed statement, not proof.",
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
  const { operator, network, at, signature } = body;
  const url = body.url ?? "";
  if (typeof operator !== "string" || !NAME.test(operator.trim())) {
    return reply(400, { error: "operator is who runs this validator, 2 to 60 characters" });
  }
  if (typeof network !== "string" || !NAME.test(network.trim())) {
    return reply(400, {
      error: "network is where it runs (a provider and region, or an ISP), 2 to 60 characters",
    });
  }
  if (typeof url !== "string" || url.length > 200 || (url !== "" && !/^https:\/\/\S+$/.test(url))) {
    return reply(400, { error: "url is empty or an https link, at most 200 characters" });
  }
  if (typeof at !== "number" || !Number.isSafeInteger(at)) {
    return reply(400, { error: "at is the time of the statement, in unix seconds" });
  }
  if (Math.abs(now - at) > MAX_CLOCK_SKEW_SECONDS) {
    return reply(400, { error: "the statement is too old or from the future; check the clock" });
  }
  if (typeof signature !== "string" || !isHex(signature) || signature.length !== 132) {
    return reply(400, { error: "signature is the validator's 65-byte signature" });
  }
  let validator: Address;
  try {
    validator = await recoverTypedDataAddress({
      domain: operatorDomain(),
      types: OPERATOR_TYPES,
      primaryType: "Operator",
      message: { operator, network, url, at: BigInt(at) },
      signature,
    });
  } catch {
    return reply(400, { error: "the signature is not valid" });
  }
  if (options.readStake) {
    let stakedSomewhere = false;
    for (const evaluator of EVALUATORS) {
      if ((await options.readStake(evaluator, validator)) >= MIN_POSTING_STAKE) {
        stakedSomewhere = true;
        break;
      }
    }
    if (!stakedSomewhere) {
      return reply(403, { error: "the signer has not staked on a current evaluator" });
    }
  }
  const row: OperatorRow = {
    validator,
    operator: operator.trim(),
    network: network.trim(),
    ...(url !== "" ? { url } : {}),
    declaredAt: now,
  };
  try {
    await store.put(row);
  } catch (error) {
    if (tableMissing(error)) return reply(503, { error: "statements are not open yet" });
    throw error;
  }
  return reply(200, { stored: true, ...row });
}

interface Row {
  validator: string;
  operator: string;
  network: string;
  url: string | null;
  declared_at: number;
}

/** Statements on the D1 database `arl-verification` (db/verification/0015_operators.sql). */
export function d1OperatorStore(db: D1Like): OperatorStore {
  return {
    async put(row) {
      await db
        .prepare(
          "INSERT INTO operators (validator, operator, network, url, declared_at) VALUES (?, ?, ?, ?, ?) " +
            "ON CONFLICT (validator) DO UPDATE SET operator = excluded.operator, network = excluded.network, " +
            "url = excluded.url, declared_at = excluded.declared_at",
        )
        .bind(
          row.validator.toLowerCase(),
          row.operator,
          row.network,
          row.url ?? null,
          row.declaredAt,
        )
        .run();
    },
    async list() {
      const { results } = await db
        .prepare(
          "SELECT validator, operator, network, url, declared_at FROM operators " +
            "ORDER BY declared_at DESC LIMIT 500",
        )
        .bind()
        .all();
      return (results as Row[]).map((r) => ({
        validator: getAddress(r.validator),
        operator: r.operator,
        network: r.network,
        ...(r.url ? { url: r.url } : {}),
        declaredAt: r.declared_at,
      }));
    },
  };
}

/** Signatures per signer and fresh "online" notes, read from the queue's own tables. */
export function d1Activity(db: D1Like) {
  return async (since: number, onlineSince: number): Promise<Activity> => {
    const sigs = await db
      .prepare(
        "SELECT signer, COUNT(*) AS n FROM signatures WHERE posted_at >= ? GROUP BY signer LIMIT 500",
      )
      .bind(since)
      .all();
    const online = await db
      .prepare(
        "SELECT validator, MAX(seen_at) AS seen_at FROM presence WHERE seen_at >= ? GROUP BY validator LIMIT 500",
      )
      .bind(onlineSince)
      .all();
    return {
      signatures: (sigs.results as { signer: string; n: number }[]).map((r) => ({
        signer: getAddress(r.signer),
        count: r.n,
      })),
      online: (online.results as { validator: string; seen_at: number }[]).map((r) => ({
        validator: getAddress(r.validator),
        seenAt: r.seen_at,
      })),
    };
  };
}

export function memoryOperatorStore(): OperatorStore {
  const rows = new Map<string, OperatorRow>();
  return {
    put(row) {
      rows.set(row.validator.toLowerCase(), row);
      return Promise.resolve();
    },
    list() {
      return Promise.resolve([...rows.values()].sort((a, b) => b.declaredAt - a.declaredAt));
    },
  };
}
