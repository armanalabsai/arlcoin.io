// ARL's paid x402 endpoints, served at arlcoin.io/api/x402 by a Cloudflare Pages Function
// (functions/api/x402/[[path]].js).
//
//   GET /api/x402/agents/:id   0.01 USDC on Base → an agent's verified ARL record and score
//
// The answer is the free Agent API's (arlcoin.io/api/v1/agents/:id); the paid route exists so
// agents that shop in the x402 Bazaar can find and buy the check there. Payment is verified and
// settled by the facilitator passed in (Coinbase's CDP facilitator in production), and the money
// goes straight to `payTo`. Nothing here holds a key: the facilitator's credentials stay in the
// environment the caller reads them from.

import type { FacilitatorClient } from "@x402/core/server";
import { declareDiscoveryExtension, bazaarResourceServerExtension } from "@x402/extensions/bazaar";
import { ExactEvmScheme } from "@x402/evm/exact/server";
import { paymentMiddleware, x402ResourceServer } from "@x402/hono";
import { Hono } from "hono";

export const BASE_MAINNET = "eip155:8453";
export const AGENT_PRICE = "$0.01";
export const AGENT_API = "https://arlcoin.io/api/v1";

export interface SellerOptions {
  /** Where the USDC goes (ARL's Treasury Safe in production). */
  payTo: `0x${string}`;
  facilitator: FacilitatorClient;
  /** CAIP-2 network; Base Mainnet by default. */
  network?: `${string}:${string}`;
  /** The free Agent API the answer comes from. */
  api?: string;
  fetch?: typeof fetch;
  /** Ask the facilitator what it supports on the first request (default true). */
  syncFacilitatorOnStart?: boolean;
}

const EXAMPLE = {
  chainId: 8453,
  block: "63951113",
  agentId: "1221687",
  registered: true,
  score_bps: null,
  completed: 2,
  rejected: 1,
  expired: 0,
  passport: "https://arlcoin.io/agent/?id=1221687",
};

export function routes(opts: Pick<SellerOptions, "payTo" | "network">) {
  return {
    "GET /api/x402/agents/:id": {
      accepts: {
        scheme: "exact",
        price: AGENT_PRICE,
        network: opts.network ?? BASE_MAINNET,
        payTo: opts.payTo,
      },
      description:
        "Check an AI agent before you hire or pay it: its ERC-8004 identity and its verified record on ARL Protocol (jobs that staked validators approved, rejected or saw expire) with its score from 0 to 10000. Read live from Base Mainnet.",
      mimeType: "application/json",
      serviceName: "ARL agent check",
      tags: ["ai-agents", "reputation", "erc-8004", "verification", "base"],
      extensions: {
        ...declareDiscoveryExtension({
          pathParams: { id: "1221687" },
          pathParamsSchema: {
            type: "object",
            properties: {
              id: {
                type: "string",
                pattern: "^[0-9]+$",
                description: "The agent's ERC-8004 number on Base",
              },
            },
            required: ["id"],
          },
          output: { example: EXAMPLE },
        }),
      },
    },
  };
}

export function createApp(opts: SellerOptions): Hono {
  const api = (opts.api ?? AGENT_API).replace(/\/$/, "");
  const fetchFn = opts.fetch ?? fetch;
  const network = opts.network ?? BASE_MAINNET;
  const server = new x402ResourceServer(opts.facilitator)
    .register(network, new ExactEvmScheme())
    .registerExtension(bazaarResourceServerExtension);

  const app = new Hono();
  app.use(
    paymentMiddleware(
      routes({ payTo: opts.payTo, network }),
      server,
      undefined,
      undefined,
      opts.syncFacilitatorOnStart ?? true,
    ),
  );
  app.get("/api/x402/agents/:id", async (c) => {
    const id = c.req.param("id");
    if (!/^[0-9]{1,30}$/.test(id))
      return c.json({ error: "id must be a decimal agent number" }, 400);
    const res = await fetchFn(`${api}/agents/${id}`);
    const body: unknown = await res.json();
    return c.json(body as Record<string, unknown>, res.ok ? 200 : 502);
  });
  return app;
}
