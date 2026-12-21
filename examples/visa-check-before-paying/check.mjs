// Check before paying, for card payments an AI agent makes through Visa Intelligent Commerce.
//
// Before the agent asks Visa to set up a purchase instruction, ARL looks up the merchant's
// verified record (staked validators re-ran the merchant's past work and signed public proofs).
// The instruction is only created when the record passes the buyer's policy, and its mandate
// is capped at the amount ARL allowed. After delivery, the same order can be recorded with the
// signed order proof in ../order-proof.
//
// Read-only on ARL: no wallet key, no transaction. This file never reads Visa credentials; the
// live call goes through a function you pass in (see run.mjs and the README).

const DEFAULT_API = "https://arlcoin.io/api/v1";

/**
 * Decide whether the agent may pay this merchant.
 *
 * @param {{ merchantName: string, arlWallet?: string, amountMinor: number, currency: string }} offer
 *   `arlWallet` is the address the merchant publishes as its ARL identity (for example in its
 *   order-proof registry). `amountMinor` is the price in the currency's smallest unit.
 * @param {{ minScoreBps?: number, maxUnknownMinor?: number, maxAmountMinor?: number,
 *   apiBase?: string, fetch?: typeof fetch }} [policy]
 */
export async function checkMerchant(offer, policy = {}) {
  const min = policy.minScoreBps ?? 8000;
  const maxUnknown = policy.maxUnknownMinor ?? 0;
  const api = (policy.apiBase ?? DEFAULT_API).replace(/\/$/, "");
  if (!/^https:\/\/[^/?#]+(\/[^?#]*)?$/.test(api)) throw new Error("apiBase must be an https URL");
  const f = policy.fetch ?? fetch;
  const amount = offer.amountMinor;
  const base = { merchantName: offer.merchantName, amountMinor: amount, currency: offer.currency };

  if (!Number.isSafeInteger(amount) || amount <= 0) {
    return {
      ...base,
      allow: false,
      scoreBps: null,
      agentId: null,
      proof: null,
      reason: "bad_amount",
    };
  }
  if (policy.maxAmountMinor !== undefined && amount > policy.maxAmountMinor) {
    return {
      ...base,
      allow: false,
      scoreBps: null,
      agentId: null,
      proof: null,
      reason: "over_limit",
    };
  }
  const unknown = (reason) => ({
    ...base,
    allow: amount <= maxUnknown,
    scoreBps: null,
    agentId: null,
    proof: null,
    reason: amount <= maxUnknown ? `${reason}_small_amount_allowed` : reason,
  });

  if (!/^0x[0-9a-fA-F]{40}$/.test(offer.arlWallet ?? "")) return unknown("no_arl_identity");
  let agents;
  try {
    const res = await f(`${api}/agents/by-wallet/${offer.arlWallet.toLowerCase()}`);
    if (!res.ok) return unknown("lookup_failed");
    agents = (await res.json()).agents ?? [];
  } catch {
    return unknown("lookup_failed");
  }
  if (agents.length === 0) return unknown("no_arl_record");

  let best = null;
  for (const a of agents) {
    // Only plain numeric ids go into a request URL.
    if (!/^\d{1,30}$/.test(String(a.agentId))) continue;
    try {
      const s = await f(`${api}/agents/${String(a.agentId)}/score`);
      if (!s.ok) continue;
      const bps = (await s.json()).score_bps;
      if (typeof bps === "number" && (best === null || bps > best.bps)) {
        best = { id: String(a.agentId), bps };
      }
    } catch {
      // a score that cannot be read counts as no score
    }
  }
  if (best === null) return unknown("no_verified_job");
  const allow = best.bps >= min;
  return {
    ...base,
    allow,
    scoreBps: best.bps,
    agentId: best.id,
    proof: `https://arlcoin.io/agent/?id=${best.id}`,
    reason: allow ? "score_ok" : "score_too_low",
  };
}

/** Minor units to the decimal string Visa mandates use ("12.50"). Two-decimal currencies only. */
export function toDecimal(amountMinor) {
  const s = String(amountMinor).padStart(3, "0");
  return `${s.slice(0, -2)}.${s.slice(-2)}`;
}

/**
 * The mandate for a Visa Intelligent Commerce purchase instruction, capped at what ARL allowed.
 * Field names follow Visa's public toolkit (github.com/visa/ai, MIT).
 */
export function buildMandate(offer, decision, { mandateId, effectiveUntilTime }) {
  if (!decision.allow) throw new Error(`ARL refused the merchant: ${decision.reason}`);
  return {
    mandateId,
    preferredMerchantName: offer.merchantName,
    declineThreshold: { amount: toDecimal(decision.amountMinor), currencyCode: offer.currency },
    effectiveUntilTime,
    quantity: String(offer.quantity ?? 1),
    description: offer.description ?? "",
  };
}

/**
 * The `mandate` event data for ../order-proof, so the same limits are signed by the buyer and
 * checked against what the merchant ships.
 */
export function orderProofMandate(offer) {
  return {
    sku: offer.sku,
    max_qty: offer.quantity ?? 1,
    max_price: offer.amountMinor,
    currency: offer.currency,
  };
}

/**
 * Wrap the function that creates the Visa purchase instruction (for example the
 * `initiatePurchaseInstruction` method of Visa's API client). The wrapped function checks the
 * merchant first and never calls Visa when ARL refuses.
 */
export function withArlCheck(initiate, policy = {}) {
  return async (offer, payload) => {
    const decision = await checkMerchant(offer, policy);
    if (!decision.allow) return { decision, instruction: null };
    const mandate = buildMandate(offer, decision, payload.mandateOptions);
    const body = { ...payload, mandates: [mandate] };
    delete body.mandateOptions;
    const instruction = await initiate(body);
    return { decision, instruction };
  };
}
