// ARL's agent check, sold on Incentiv Mainnet (eip155:24101) for USDC through Incentiv's x402
// facilitator. Same answer as the Base route in packages/x402-seller; only the network, the payment schemes and
// the facilitator differ. Incentiv does not use x402's "exact" scheme: a buyer pays with a plain
// transaction (incentiv-eoa-tx) or a smart-account operation (incentiv-userop), and the seller
// offers both.
//
// Nothing here holds a key. `payTo` is only an address; the facilitator never holds the funds.
// Listing in Incentiv's discovery needs a signature by the key of `payTo` and is left out on
// purpose: that key is the owner's.

import { HTTPFacilitatorClient, x402ResourceServer } from "@x402/core/server";
import { paymentMiddleware } from "@x402/hono";
import { IncentivEoaTxScheme, IncentivUserOpScheme } from "@incentiv/x402";
import { Hono } from "hono";

// The free Agent API the answer comes from, and the price of the same check on Base
// (packages/x402-seller/src/app.ts).
export const AGENT_API = "https://arlcoin.io/api/v1";
export const AGENT_PRICE = "$0.01";

export const INCENTIV_MAINNET = "eip155:24101";
export const INCENTIV_FACILITATOR = "https://x402.incentiv.io";
export const INCENTIV_SCHEMES = ["incentiv-eoa-tx", "incentiv-userop"];
export const INCENTIV_ROUTE = "GET /api/x402-incentiv/agents/:id";

/**
 * @param {{ payTo: `0x${string}`, price?: string }} opts
 */
export function incentivRoutes(opts) {
  return {
    [INCENTIV_ROUTE]: {
      accepts: INCENTIV_SCHEMES.map((scheme) => ({
        scheme,
        network: INCENTIV_MAINNET,
        payTo: opts.payTo,
        price: opts.price ?? AGENT_PRICE,
        maxTimeoutSeconds: 120,
        // Settle before the answer is read, so nothing is served on an unsettled payment.
        extra: { paymentFlow: "upfront" },
      })),
      description:
        "Check an AI agent before you hire or pay it: its ERC-8004 identity and its verified record on ARL Protocol (jobs that staked validators approved, rejected or saw expire) with its score from 0 to 10000. Read live from Base Mainnet.",
      mimeType: "application/json",
    },
  };
}

/**
 * @param {{ payTo: `0x${string}`, facilitator?: object, price?: string, api?: string,
 *   fetch?: typeof fetch, syncFacilitatorOnStart?: boolean }} opts
 *   `payTo` is where the USDC goes on Incentiv Mainnet; the facilitator is Incentiv's public one
 *   by default; the price is in USD and paid in USDC.
 */
export function createIncentivApp(opts) {
  const api = (opts.api ?? AGENT_API).replace(/\/$/, "");
  const fetchFn = opts.fetch ?? fetch;
  const facilitator = opts.facilitator ?? new HTTPFacilitatorClient({ url: INCENTIV_FACILITATOR });
  const server = new x402ResourceServer(facilitator)
    .register(INCENTIV_MAINNET, new IncentivEoaTxScheme())
    .register(INCENTIV_MAINNET, new IncentivUserOpScheme());

  const app = new Hono();
  app.use(
    paymentMiddleware(
      incentivRoutes(opts),
      server,
      undefined,
      undefined,
      opts.syncFacilitatorOnStart ?? true,
    ),
  );
  app.get("/api/x402-incentiv/agents/:id", async (c) => {
    const id = c.req.param("id");
    if (!/^[0-9]{1,30}$/.test(id))
      return c.json({ error: "id must be a decimal agent number" }, 400);
    const res = await fetchFn(`${api}/agents/${id}`);
    const body = await res.json();
    return c.json(body, res.ok ? 200 : 502);
  });
  return app;
}
