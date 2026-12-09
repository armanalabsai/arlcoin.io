/**
 * ARL payment guard for the Cloudflare Agents SDK.
 *
 * `withX402Client(client, { account, confirmationCallback })` asks a callback before it pays an
 * x402 seller. `arlPaymentGuard()` is that callback: it looks up each seller (`payTo`) on ARL
 * Protocol, where staked validators re-ran the seller's past work on Base and signed public proofs,
 * and approves the payment only when the seller's verified score is high enough. A seller with no
 * ARL record can still be paid up to a small amount you choose. Read-only: no key, no transaction.
 */

/** The fields of an x402 payment requirement this guard reads (x402 v2, as `@x402/core` types it). */
export interface PaymentRequirementLike {
  network: string;
  payTo: string;
  amount?: string;
  maxAmountRequired?: string;
  asset?: string;
}

export interface ArlGuardOptions {
  /** Lowest verified score to pay, in basis points (10000 = every finished job approved). Default 7000. */
  minScoreBps?: number;
  /** Largest amount, in the asset's atomic units, paid to a seller with no ARL record. Default 10000 (0.01 USDC). Set 0 to pay only sellers with a record. */
  maxUnknownAmount?: bigint;
  /** Agent API base. Default https://arlcoin.io/api/v1 */
  apiBase?: string;
  fetch?: typeof fetch;
  /** Called with every decision, for logs or a UI. */
  onDecision?: (d: ArlDecision) => void;
}

export interface ArlDecision {
  payTo: string;
  network: string;
  amount: bigint;
  approve: boolean;
  /** Best verified score among the agents this wallet stands behind; null when none has one. */
  scoreBps: number | null;
  agentId: string | null;
  reason: string;
  /** Where anyone can open the seller's public record. */
  proof: string | null;
}

const BASE = "eip155:8453";

function amountOf(r: PaymentRequirementLike): bigint {
  const raw = r.amount ?? r.maxAmountRequired ?? "0";
  return /^[0-9]+$/.test(raw) ? BigInt(raw) : 0n;
}

function isBase(network: string): boolean {
  return network === BASE || network === "base";
}

interface ByWallet {
  agents?: { agentId: string; score?: string }[];
}
interface Score {
  score_bps?: number | null;
}

/** Checks one payment requirement against the seller's ARL record. */
export async function checkPayee(
  r: PaymentRequirementLike,
  opts: ArlGuardOptions = {},
): Promise<ArlDecision> {
  const api = (opts.apiBase ?? "https://arlcoin.io/api/v1").replace(/\/$/, "");
  const f = opts.fetch ?? fetch;
  const min = opts.minScoreBps ?? 7000;
  const maxUnknown = opts.maxUnknownAmount ?? 10000n;
  const amount = amountOf(r);
  const base = { payTo: r.payTo, network: r.network, amount };
  const unknown = (reason: string): ArlDecision => ({
    ...base,
    approve: amount <= maxUnknown,
    scoreBps: null,
    agentId: null,
    proof: null,
    reason:
      amount <= maxUnknown ? `${reason}; small amount allowed` : `${reason}; amount above limit`,
  });

  if (!isBase(r.network) || !/^0x[0-9a-fA-F]{40}$/.test(r.payTo)) {
    return unknown("seller is not on Base, so ARL has no record");
  }
  const res = await f(`${api}/agents/by-wallet/${r.payTo}`);
  if (!res.ok) return unknown(`ARL lookup failed (${String(res.status)})`);
  const agents = ((await res.json()) as ByWallet).agents ?? [];
  if (agents.length === 0) return unknown("seller has no ARL record");

  let best: { id: string; bps: number } | null = null;
  for (const a of agents) {
    const s = await f(`${api}/agents/${a.agentId}/score`);
    if (!s.ok) continue;
    const bps = ((await s.json()) as Score).score_bps;
    if (typeof bps === "number" && (best === null || bps > best.bps)) {
      best = { id: a.agentId, bps };
    }
  }
  if (best === null) return unknown("seller has no finished verified job yet");
  const approve = best.bps >= min;
  return {
    ...base,
    approve,
    scoreBps: best.bps,
    agentId: best.id,
    proof: `https://arlcoin.io/agent/?id=${best.id}`,
    reason: approve
      ? `verified score ${String(best.bps)} >= ${String(min)}`
      : `verified score ${String(best.bps)} < ${String(min)}`,
  };
}

/**
 * The confirmation callback for `withX402Client`. Approves only when every offered requirement
 * passes, since the client may pick any of them.
 */
export function arlPaymentGuard(
  opts: ArlGuardOptions = {},
): (requirements: PaymentRequirementLike[]) => Promise<boolean> {
  return async (requirements) => {
    if (requirements.length === 0) return false;
    for (const r of requirements) {
      const d = await checkPayee(r, opts);
      opts.onDecision?.(d);
      if (!d.approve) return false;
    }
    return true;
  };
}
