/**
 * ARL payment guard for agent payments: x402 (Cloudflare Agents SDK) and MPP (mppx).
 *
 * `withX402Client(client, { account, confirmationCallback })` asks a callback before it pays an
 * x402 seller. `arlPaymentGuard()` is that callback: it looks up each seller (`payTo`) on ARL
 * Protocol, where staked validators re-ran the seller's past work on Base and signed public proofs,
 * and approves the payment only when the seller's verified score is high enough. A seller with no
 * ARL record can still be paid up to a small amount you choose. Read-only: no key, no transaction.
 *
 * Optional: `proofRail` adds a Proof Rail payee check (https://proofrail.me) next to the ARL record.
 * Off by default. The caller supplies the receipt (bought from Proof Rail over x402); the guard
 * checks its signature, wallet, status and age and refuses the payment when it does not pass.
 */

import { checkPayeeReceipt, type PayeeCheck } from "../../mcp/src/payee.ts";

export type { PayeeCheck };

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
  /**
   * Also look sellers up when they are paid on another EVM chain (any `eip155:` network), by the
   * same address. Right for ordinary wallets; a smart-contract wallet can differ per chain.
   * Default false: only Base.
   */
  anyEvmChain?: boolean;
  /**
   * Also require a Proof Rail payee check for the seller's wallet. Off when not set. Proof Rail
   * checks the payee only: whether a current public record proves control of the address.
   */
  proofRail?: ProofRailOptions;
}

export interface ProofRailOptions {
  /**
   * The Proof Rail payee-check receipt for this wallet (schema proof_rail.payee_check.v1), or
   * undefined when there is none. Buy it from Proof Rail (POST
   * https://proofrail.me/api/v1/agent/payee-check, x402); this package never pays for it.
   */
  receipt: (wallet: string) => Promise<unknown>;
  /** Oldest receipt to accept, in hours. Default 24. */
  maxAgeHours?: number;
  /** For tests. */
  now?: () => number;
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
  /** The Proof Rail payee check, when `proofRail` is set and the ARL record passed. */
  proofRail?: PayeeCheck | null;
}

/** Runs the Proof Rail payee check for `wallet`; null when no receipt was supplied. */
export async function proofRailCheck(
  wallet: string,
  opts: ProofRailOptions,
): Promise<PayeeCheck | null> {
  const receipt = await opts.receipt(wallet);
  if (receipt === undefined || receipt === null) return null;
  return checkPayeeReceipt(receipt, wallet, opts.maxAgeHours ?? 24, (opts.now ?? Date.now)());
}

async function withProofRail(d: ArlDecision, opts: ArlGuardOptions): Promise<ArlDecision> {
  if (!opts.proofRail || !d.approve) return d;
  if (!/^0x[0-9a-fA-F]{40}$/.test(d.payTo)) {
    return {
      ...d,
      approve: false,
      proofRail: null,
      reason: `${d.reason}; Proof Rail check needs an EVM address`,
    };
  }
  const pr = await proofRailCheck(d.payTo, opts.proofRail);
  if (pr === null) {
    return {
      ...d,
      approve: false,
      proofRail: null,
      reason: `${d.reason}; no Proof Rail payee check receipt`,
    };
  }
  return pr.accepted
    ? {
        ...d,
        proofRail: pr,
        reason: `${d.reason}; Proof Rail payee check passed (${String(pr.checkedAt)})`,
      }
    : {
        ...d,
        approve: false,
        proofRail: pr,
        reason: `${d.reason}; Proof Rail payee check: ${pr.problems.join("; ")}`,
      };
}

const BASE = "eip155:8453";

// Security report 2026-12-13: an amount that is not plain decimal digits (hex, padding, signs)
// was read as 0 and so passed the unknown-seller limit, while settlement reads it with BigInt.
// Such an amount is now refused outright instead of guessed.
function amountOf(r: PaymentRequirementLike): bigint | null {
  const raw = r.amount ?? r.maxAmountRequired ?? "0";
  return typeof raw === "string" && /^[0-9]{1,78}$/.test(raw) ? BigInt(raw) : null;
}

function covered(network: string, anyEvm: boolean): boolean {
  if (network === BASE || network === "base") return true;
  return anyEvm && /^eip155:[0-9]+$/.test(network);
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
  return withProofRail(await arlRecordDecision(r, opts), opts);
}

async function arlRecordDecision(
  r: PaymentRequirementLike,
  opts: ArlGuardOptions,
): Promise<ArlDecision> {
  const api = (opts.apiBase ?? "https://arlcoin.io/api/v1").replace(/\/$/, "");
  const f = opts.fetch ?? fetch;
  const min = opts.minScoreBps ?? 7000;
  const maxUnknown = opts.maxUnknownAmount ?? 10000n;
  const parsed = amountOf(r);
  if (parsed === null) {
    return {
      payTo: r.payTo,
      network: r.network,
      amount: 0n,
      approve: false,
      scoreBps: null,
      agentId: null,
      proof: null,
      reason: "the amount is not plain decimal digits, so it is refused",
    };
  }
  const amount = parsed;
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

  if (!covered(r.network, opts.anyEvmChain ?? false) || !/^0x[0-9a-fA-F]{40}$/.test(r.payTo)) {
    return unknown("seller is not on a covered chain, so ARL has no record");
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

/** The fields of an mppx `Spend.Plan` this guard reads (mppx 0.22, `mppx/client`). */
export interface MppPlanLike {
  requirement: { network: string; amount: bigint; recipient?: string | undefined };
}

/** Thrown by {@link arlMppAuthorize} to refuse a payment; mppx then signs nothing. */
export class ArlPaymentRefused extends Error {
  readonly decision: ArlDecision;
  constructor(decision: ArlDecision) {
    super(`ARL refused payment to ${decision.payTo}: ${decision.reason}`);
    this.decision = decision;
    this.name = "ArlPaymentRefused";
  }
}

/**
 * The `authorize` hook for mppx (`Mppx.create({ methods, authorize })`), which pays both MPP and
 * x402 challenges. It runs before mppx signs a credential and throws to refuse. Sellers paid on
 * Tempo or another EVM chain are looked up by the same address unless `anyEvmChain` is false.
 */
export function arlMppAuthorize(
  opts: ArlGuardOptions = {},
): (plan: MppPlanLike) => Promise<undefined> {
  const o = { anyEvmChain: true, ...opts };
  return async (plan) => {
    const q = plan.requirement;
    const d = await checkPayee(
      { network: q.network, payTo: q.recipient ?? "", amount: q.amount.toString() },
      o,
    );
    o.onDecision?.(d);
    if (!d.approve) throw new ArlPaymentRefused(d);
    return undefined;
  };
}
