// Client wallets operated by the ARL team. Jobs they open are first-party demonstrations, not
// independent demand, so readers that weigh reputation (for example a KYA trust score) can leave
// them out. Every new wallet the team uses as a job client is added here.

import { isAddressEqual, type Address } from "viem";

export const FIRST_PARTY_CLIENTS: readonly Address[] = [
  "0xe033104AE32fc7e13263B7AED577Ab20d6E47eAA",
  "0x2907Ca4052d792c64f0a72c98E4d1d354DC7a871",
];

/** True when `client` is one of the ARL team's own job client wallets. */
export function isFirstParty(client: string): boolean {
  return FIRST_PARTY_CLIENTS.some((a) => isAddressEqual(a, client as Address));
}

/** The outcomes with a `first_party` flag on each, from its `client`. */
export function markFirstParty<T extends { client: string }>(
  outcomes: readonly T[],
): (T & { first_party: boolean })[] {
  return outcomes.map((o) => ({ ...o, first_party: isFirstParty(o.client) }));
}
