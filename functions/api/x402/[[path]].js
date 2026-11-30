// Cloudflare Pages Function: arlcoin.io/api/x402/* (ARL's paid x402 endpoints, listed in the x402
// Bazaar). The routes live in packages/x402-seller/src/app.ts. Payments are verified and settled by
// Coinbase's CDP facilitator with the CDP_API_KEY_ID / CDP_API_KEY_SECRET secrets of this Pages
// project; the USDC goes to ARL's Treasury Safe. Without the secrets the endpoints answer 503.
import { createFacilitatorConfig } from "@coinbase/x402";
import { HTTPFacilitatorClient } from "@x402/core/server";

import { createApp } from "../../../packages/x402-seller/src/app.ts";

// ARL Treasury Safe on Base Mainnet (docs/mainnet-plan.md).
const TREASURY_SAFE = "0x4d9be214f71b391574a3A8dbE145AeF142eB0c13";

let app;

export async function onRequest(context) {
  const { CDP_API_KEY_ID: id, CDP_API_KEY_SECRET: secret } = context.env;
  if (!id || !secret) {
    return Response.json(
      { error: "paid endpoints are not configured yet; the free Agent API is at /api/v1" },
      { status: 503 },
    );
  }
  app ??= createApp({
    payTo: TREASURY_SAFE,
    facilitator: new HTTPFacilitatorClient(createFacilitatorConfig(id, secret)),
  });
  return app.fetch(context.request, context.env, context);
}
