// arl-reputation/1: an agent's score computed only from verified outcomes (spec/arl-reputation/
// v0.1.0). Inputs come from the chain: the evaluator's ERC-8004 feedback (tag "arl-verified",
// value 100 approved / 0 rejected) joined with the ARLJobs job (client, budget, token) and expiry
// refunds of funded jobs. Self-reported feedback is never an input: readers query the
// ReputationRegistry with the deployed evaluators as the only allowed clients.

export const REPUTATION_VERSION = "arl-reputation/1";

export type OutcomeKind = "completed" | "rejected" | "expired" | "failed";

export interface Outcome {
  /** "<escrow address>:<job id>", unique per job. */
  job: string;
  client: string;
  token: "ARL" | "USDC";
  /** Budget in base units, decimal string. */
  budget: string;
  outcome: OutcomeKind;
  /** Unix seconds when the outcome was final on chain. */
  final_at: number;
  /** Whether a dispute was raised (and ruled) on this job. */
  disputed: boolean;
}

export interface ScoreParams {
  /** Half-life of an outcome's weight, in seconds. */
  half_life_seconds: number;
  /** Highest share of total weight a single client may contribute (anti wash-trading). */
  max_client_share: number;
  /** Outcomes needed before a score is published. */
  min_outcomes: number;
  /** Distinct clients needed before a score is published. */
  min_clients: number;
}

export const DEFAULT_PARAMS: ScoreParams = {
  half_life_seconds: 180 * 24 * 3600,
  max_client_share: 0.25,
  min_outcomes: 3,
  min_clients: 2,
};

export interface Score {
  version: typeof REPUTATION_VERSION;
  /** 0–10000 basis points (100.00 %), or null when there is not enough history. */
  score_bps: number | null;
  outcomes: number;
  clients: number;
  completed: number;
  rejected: number;
  expired: number;
  disputed: number;
}

const DECIMALS = { ARL: 18, USDC: 6 } as const;

export class ReputationError extends Error {
  override name = "ReputationError";
}

/** Whole token units, dampened: 1 + log10(1 + units). Budgets in different tokens are not priced. */
function sizeWeight(token: Outcome["token"], budget: string): number {
  if (!/^(0|[1-9][0-9]*)$/.test(budget))
    throw new ReputationError("budget must be a decimal string");
  const units = Number(BigInt(budget) / 10n ** BigInt(DECIMALS[token]));
  return 1 + Math.log10(1 + units);
}

/**
 * The factor each client's weight is multiplied by so that none holds more than `share` of the
 * result, keeping its own success ratio.
 *
 * With at least 1 / share clients, every client above a limit L is cut to it, and L is measured
 * against the weights as they are after the cut: with the k heaviest cut and `rest` the weight of
 * the others, L = share * rest / (1 - share * k), for the smallest k at which no remaining client
 * is above L. Measured against the others' uncut weight, two dominant clients each looked small
 * beside the other and kept almost all of the result (security report 2026-12-28).
 *
 * With fewer clients the rule cannot hold. A dominant client is then cut to share / (1 - share)
 * of the others' weight, as before.
 */
function clientFactors(weights: number[], share: number): number[] {
  const total = weights.reduce((s, x) => s + x, 0);
  if (weights.length * share < 1) {
    return weights.map((w) => {
      const cap = (share / (1 - share)) * (total - w);
      return weights.length > 1 && w > cap ? cap / w : 1;
    });
  }
  const sorted = [...weights].sort((a, b) => b - a);
  let rest = total;
  let limit = Infinity;
  for (let k = 0; k < sorted.length && share * k < 1; k++) {
    limit = (share * rest) / (1 - share * k);
    if ((sorted[k] ?? 0) <= limit) break;
    rest -= sorted[k] ?? 0;
  }
  return weights.map((w) => (w > limit ? limit / w : 1));
}

/**
 * Computes the score. Completed counts 100, rejected and expired (a funded job the provider did
 * not deliver) count 0; failed jobs (the committee did not decide) are not the provider's doing
 * and are excluded. Each outcome is weighted by budget size and recency; a client's total weight
 * is capped at `max_client_share` of the total, so one counterparty cannot buy a reputation.
 */
export function reputationScore(
  outcomes: Outcome[],
  now: number,
  params: ScoreParams = DEFAULT_PARAMS,
): Score {
  const seen = new Set<string>();
  const counted = outcomes.filter((o) => {
    if (seen.has(o.job)) throw new ReputationError(`duplicate outcome for ${o.job}`);
    seen.add(o.job);
    if (o.final_at > now) throw new ReputationError(`outcome in the future: ${o.job}`);
    return o.outcome !== "failed";
  });

  const byClient = new Map<string, { w: number; wv: number }>();
  for (const o of counted) {
    const age = now - o.final_at;
    const w = sizeWeight(o.token, o.budget) * Math.pow(0.5, age / params.half_life_seconds);
    const value = o.outcome === "completed" ? 1 : 0;
    const key = o.client.toLowerCase();
    const c = byClient.get(key) ?? { w: 0, wv: 0 };
    c.w += w;
    c.wv += w * value;
    byClient.set(key, c);
  }

  const clients = [...byClient.values()];
  const factors = clientFactors(
    clients.map((c) => c.w),
    params.max_client_share,
  );
  let w = 0;
  let wv = 0;
  clients.forEach((c, i) => {
    const f = factors[i] ?? 1;
    w += c.w * f;
    wv += c.wv * f;
  });

  const enough = counted.length >= params.min_outcomes && byClient.size >= params.min_clients;
  return {
    version: REPUTATION_VERSION,
    score_bps: enough && w > 0 ? Math.round((wv / w) * 10_000) : null,
    outcomes: counted.length,
    clients: byClient.size,
    completed: counted.filter((o) => o.outcome === "completed").length,
    rejected: counted.filter((o) => o.outcome === "rejected").length,
    expired: counted.filter((o) => o.outcome === "expired").length,
    disputed: counted.filter((o) => o.disputed).length,
  };
}
