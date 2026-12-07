// The trust explorer (/explorer): one search box for anything ARL records, and the network read
// from the Agent API (the trust graph of verified work, the staked validators, the latest checks).
// This module holds what can be tested without a browser: reading the search box, the totals and
// the layout of the trust graph drawing. Every figure comes from the API; nothing is typed in here.

/** What the search box was asked for. */
export type ExplorerQuery =
  | { readonly kind: "agent"; readonly id: string }
  | { readonly kind: "job"; readonly token: "ARL" | "USDC"; readonly id: string }
  | { readonly kind: "wallet"; readonly address: string }
  | { readonly kind: "check"; readonly id: string }
  | { readonly kind: "none" };

/**
 * Reads the search box. An agent is its ERC-8004 number ("1221687" or "agent 1221687"), a job is
 * "job 5", "ARL 5" or "USDC 3" (a bare "job" means the ARL escrow), a wallet is a 20-byte address
 * and a check is a 32-byte request id.
 */
export function parseQuery(input: string): ExplorerQuery {
  const q = input.trim().replace(/\s+/g, " ");
  if (/^0x[0-9a-fA-F]{64}$/.test(q)) return { kind: "check", id: q.toLowerCase() };
  if (/^0x[0-9a-fA-F]{40}$/.test(q)) return { kind: "wallet", address: q };
  const job = /^(?:(arl|usdc)[ \-#/]?(?:job)?|job)[ \-#/]?#?([0-9]{1,30})$/i.exec(q);
  if (job) {
    const token = job[1]?.toUpperCase() === "USDC" ? "USDC" : "ARL";
    return { kind: "job", token, id: BigInt(job[2] as string).toString() };
  }
  const agent = /^(?:agent[ \-#]?)?#?([0-9]{1,30})$/i.exec(q);
  if (agent) return { kind: "agent", id: BigInt(agent[1] as string).toString() };
  return { kind: "none" };
}

/** The `?q=` value that brings the explorer back to a query. */
export function queryParam(q: ExplorerQuery): string {
  switch (q.kind) {
    case "agent":
      return q.id;
    case "job":
      return `${q.token}-${q.id}`;
    case "wallet":
      return q.address;
    case "check":
      return q.id;
    case "none":
      return "";
  }
}

/** One edge of `GET /api/v1/graph`: a client and an agent, and how their verified jobs ended. */
export interface GraphEdge {
  readonly client: string;
  readonly agentId: string;
  readonly completed: number;
  readonly rejected: number;
  readonly expired: number;
  readonly disputed: number;
  /** Base units per token, as decimal strings. */
  readonly paid: Readonly<Record<string, string>>;
  readonly first: number;
  readonly latest: number;
}

/** One entry of `GET /api/v1/validators`. */
export interface ValidatorEntry {
  readonly token: string;
  readonly evaluator: string;
  readonly validator: string;
  readonly accepted: number;
  readonly approved: number;
  readonly rejected: number;
  readonly slashes: number;
  readonly since: number;
  /** Base units of the evaluator's stake token. */
  readonly stake: string;
  readonly locked: string;
}

/** Decimals of each payment token on Base. */
export const DECIMALS: Readonly<Record<string, number>> = { ARL: 18, USDC: 6 };

/** A base-unit amount as a readable figure: "1,300" or "12.5". At most two decimals. */
export function formatAmount(units: string | bigint, token: string): string {
  const decimals = DECIMALS[token] ?? 18;
  const v = typeof units === "bigint" ? units : BigInt(units);
  const scale = 10n ** BigInt(decimals);
  const whole = v / scale;
  const cents = ((v % scale) * 100n) / scale;
  const w = whole.toLocaleString("en-US");
  return cents === 0n ? w : `${w}.${cents.toString().padStart(2, "0").replace(/0$/, "")}`;
}

export interface NetworkTotals {
  readonly agents: number;
  readonly clients: number;
  /** Verified jobs that ended: paid, rejected or not delivered. */
  readonly jobs: number;
  readonly paidJobs: number;
  readonly disputed: number;
  /** Paid out to agents through verified jobs, base units per token. */
  readonly paid: Readonly<Record<string, bigint>>;
  /** Distinct validator addresses with stake. */
  readonly validators: number;
  /** Stake per token, base units. */
  readonly staked: Readonly<Record<string, bigint>>;
  readonly slashes: number;
}

/** The network's totals, from the trust graph's edges and the validator list. */
export function networkTotals(
  agents: readonly { agentId: string }[],
  edges: readonly GraphEdge[],
  validators: readonly ValidatorEntry[],
): NetworkTotals {
  const paid: Record<string, bigint> = {};
  let jobs = 0;
  let paidJobs = 0;
  let disputed = 0;
  for (const e of edges) {
    jobs += e.completed + e.rejected + e.expired;
    paidJobs += e.completed;
    disputed += e.disputed;
    for (const [token, amount] of Object.entries(e.paid)) {
      paid[token] = (paid[token] ?? 0n) + BigInt(amount);
    }
  }
  const staked: Record<string, bigint> = {};
  const active = new Set<string>();
  let slashes = 0;
  for (const v of validators) {
    const stake = BigInt(v.stake);
    if (stake > 0n) active.add(v.validator.toLowerCase());
    staked[v.token] = (staked[v.token] ?? 0n) + stake;
    slashes += v.slashes;
  }
  return {
    agents: agents.length,
    clients: new Set(edges.map((e) => e.client.toLowerCase())).size,
    jobs,
    paidJobs,
    disputed,
    paid,
    validators: active.size,
    staked,
    slashes,
  };
}

/** A point of the trust graph drawing. */
export interface GraphNode {
  readonly id: string;
  readonly side: "client" | "agent";
  readonly x: number;
  readonly y: number;
  /** Verified jobs that ended through this node. */
  readonly jobs: number;
}

export interface GraphLine {
  readonly from: GraphNode;
  readonly to: GraphNode;
  readonly jobs: number;
  /** Stroke width, 1.5 to 8, by the share of the busiest edge. */
  readonly width: number;
  /** True when one of its jobs was rejected, not delivered or disputed. */
  readonly troubled: boolean;
}

export interface GraphLayout {
  readonly width: number;
  readonly height: number;
  readonly nodes: readonly GraphNode[];
  readonly lines: readonly GraphLine[];
}

const ROW = 56;
const PAD = 40;

/**
 * Clients on the left, agents on the right, each column ordered by jobs (most first) and centred
 * against the other; one line per client-agent pair, thicker for more jobs.
 */
export function graphLayout(edges: readonly GraphEdge[], width = 640): GraphLayout {
  const count = (pick: (e: GraphEdge) => string) => {
    const m = new Map<string, number>();
    for (const e of edges) {
      m.set(pick(e), (m.get(pick(e)) ?? 0) + e.completed + e.rejected + e.expired);
    }
    return [...m].sort((a, b) => b[1] - a[1] || a[0].localeCompare(b[0]));
  };
  const clients = count((e) => e.client.toLowerCase());
  const agents = count((e) => e.agentId);
  const rows = Math.max(clients.length, agents.length, 1);
  const height = PAD * 2 + (rows - 1) * ROW;
  const column = (list: [string, number][], side: GraphNode["side"], x: number) => {
    const top = PAD + ((rows - list.length) * ROW) / 2;
    return list.map(([id, jobs], i) => ({ id, side, x, y: top + i * ROW, jobs }));
  };
  const left = column(clients, "client", 150);
  const right = column(agents, "agent", width - 150);
  const byId = new Map([...left, ...right].map((n) => [`${n.side}:${n.id}`, n]));
  const busiest = Math.max(1, ...edges.map((e) => e.completed + e.rejected + e.expired));
  const lines = edges.map((e) => {
    const jobs = e.completed + e.rejected + e.expired;
    return {
      from: byId.get(`client:${e.client.toLowerCase()}`) as GraphNode,
      to: byId.get(`agent:${e.agentId}`) as GraphNode,
      jobs,
      width: 1.5 + (6.5 * jobs) / busiest,
      troubled: e.rejected + e.expired + e.disputed > 0,
    };
  });
  return { width, height, nodes: [...left, ...right], lines };
}
