// Who ARL's buyer agent hires, and how much it may spend. Pure: the caller reads the chain and
// passes the facts in; nothing here signs or sends anything.
//
// The caps are what keep the agent safe to run unattended. A service listed on ARL Network is
// untrusted (anyone can register one), so every rule below limits what a dishonest listing, or a
// stolen agent key, can take: one paid job per provider owner, a few jobs a day, a small budget per
// job, and never more than the allowance the Ecosystem & Growth Safe has granted.

import { getAddress, type Address } from "viem";

export interface Listing {
  agentId: bigint;
  /** Owner of the ERC-8004 agent (the provider's wallet). */
  owner: Address;
  /** Who is paid (the listing's payTo). */
  payTo: Address;
  /** Price of one unit in ARL base units. */
  unitPrice: bigint;
  active: boolean;
}

export interface Caps {
  /** Most jobs opened in one UTC day. */
  maxJobsPerDay: number;
  /** Most budget for one job, in ARL base units. */
  maxBudget: bigint;
  /** Least budget worth a job, in ARL base units. */
  minBudget: bigint;
  /** Most jobs ever opened with the same provider owner. */
  maxJobsPerOwner: number;
}

export const DEFAULT_CAPS: Caps = {
  maxJobsPerDay: 10,
  maxBudget: 100n * 10n ** 18n,
  minBudget: 5n * 10n ** 18n,
  maxJobsPerOwner: 1,
};

export interface State {
  /** The agent's own address: never hired. */
  self: Address;
  /** Addresses the agent must never pay (team wallets, Safes, validators). */
  excluded: readonly Address[];
  /** Jobs the agent already opened: the provider they named and, when known, the listing's owner. */
  opened: readonly { provider: Address; owner?: Address | undefined; openedAt: bigint }[];
  /** ARL the agent can still spend: its balance plus what is left of the allowance. */
  spendable: bigint;
  /** Now, in seconds (chain time). */
  now: bigint;
}

export interface Hire {
  listing: Listing;
  budget: bigint;
}

const DAY = 86_400n;
const key = (a: Address) => getAddress(a);

/** The listings to hire now, in agent-number order, within every cap. */
export function planHires(
  listings: readonly Listing[],
  s: State,
  caps: Caps = DEFAULT_CAPS,
): Hire[] {
  const blocked = new Set([s.self, ...s.excluded].map(key));
  const perOwner = new Map<Address, number>();
  // Security report 2026-12-27: a past job counts against the listing's owner as well as its
  // payee, so an owner is not hired again by naming a new payTo.
  for (const o of s.opened) {
    const who = new Set([key(o.provider), ...(o.owner ? [key(o.owner)] : [])]);
    for (const w of who) perOwner.set(w, (perOwner.get(w) ?? 0) + 1);
  }
  const dayStart = s.now - (s.now % DAY);
  let today = s.opened.filter((o) => o.openedAt >= dayStart).length;
  let left = s.spendable;

  const hires: Hire[] = [];
  const seen = new Set<Address>();
  for (const l of [...listings].sort((a, b) => (a.agentId < b.agentId ? -1 : 1))) {
    if (today >= caps.maxJobsPerDay) break;
    if (!l.active) continue;
    const owner = key(l.owner);
    const payTo = key(l.payTo);
    // One listing per owner per run, and never a team wallet on either side of the listing.
    // Security report 2026-12-14 (L-04): the payee counts as well, so two owners that share one
    // payout wallet are not both hired in the same run.
    if (seen.has(owner) || seen.has(payTo) || blocked.has(owner) || blocked.has(payTo)) continue;
    if ((perOwner.get(owner) ?? 0) >= caps.maxJobsPerOwner) continue;
    if ((perOwner.get(payTo) ?? 0) >= caps.maxJobsPerOwner) continue;
    const budget = l.unitPrice < caps.maxBudget ? l.unitPrice : caps.maxBudget;
    if (budget < caps.minBudget) continue;
    if (budget > left) break;
    hires.push({ listing: l, budget });
    seen.add(owner);
    seen.add(payTo);
    left -= budget;
    today += 1;
  }
  return hires;
}

export interface FundFacts {
  /** The budget the job carries now (the provider sets it). */
  budget: bigint;
  /** The budget the hire was planned at, or undefined when the history holds none. */
  planned: bigint | undefined;
  /** The evaluator holds this job's committee. */
  configured: boolean;
  /** The provider approved that committee. */
  providerApproved: boolean;
}

/**
 * Why an open job of the agent's is not funded, or undefined when it may be.
 *
 * Security report 2026-12-27: the provider sets the budget on the job, so a listing priced at the
 * minimum could ask for the cap. The agent pays the budget its hire was planned at and no other,
 * and only once the provider has approved the committee.
 */
export function fundRefusal(f: FundFacts, caps: Caps = DEFAULT_CAPS): string | undefined {
  if (f.planned === undefined) return "no planned budget on record";
  if (f.budget !== f.planned)
    return `budget ${String(f.budget)} is not the planned ${String(f.planned)}`;
  if (f.budget > caps.maxBudget) return `budget ${String(f.budget)} is over the cap`;
  if (f.budget < caps.minBudget) return `budget ${String(f.budget)} is below the minimum`;
  if (!f.configured || !f.providerApproved) return "the provider has not approved the committee";
  return undefined;
}
