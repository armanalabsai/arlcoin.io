// Cloudflare Pages Function: arlcoin.io/api/x402/* (ARL's paid x402 endpoints, listed in the x402
// Bazaar). The routes live in packages/x402-seller/src/app.ts. Payments are verified and settled by
// Coinbase's CDP facilitator with the CDP_API_KEY_ID / CDP_API_KEY_SECRET secrets of this Pages
// project; the USDC goes to ARL's Treasury Safe. Without the secrets the endpoints answer 503.
// Every payment is recorded in the `arl-verification` database (VERIFICATION_DB, table
// x402_payments), which all data centres share, so one signed payment is settled and answered once.
// The Pages context goes to the app: it hands the handling of a payment to context.waitUntil, so a
// settlement that completes after its client left still reaches the record.
// A payment whose /settle answer was lost and that the facilitator then refuses is looked up on
// Base (packages/x402-seller/src/chain.ts): the content goes out only for a transfer that is there.
import { createFacilitatorConfig } from "@coinbase/x402";
import { HTTPFacilitatorClient } from "@x402/core/server";

import { createApp } from "../../../packages/x402-seller/src/app.ts";
import { baseTransfers } from "../../../packages/x402-seller/src/chain.ts";
import {
  FEE_PAYMENTS,
  HOLD_SECONDS,
  d1Payments,
} from "../../../packages/x402-seller/src/payments.ts";

// ARL Treasury Safe on Base Mainnet (docs/mainnet-plan.md).
const TREASURY_SAFE = "0x4d9be214f71b391574a3A8dbE145AeF142eB0c13";

// One request calls the facilitator at most three times (verify, settle, one more settle when the
// first says "pending"). All three must end well inside the time a request may hold a payment.
const FACILITATOR_TIMEOUT_MS = 30_000;
if (3 * FACILITATOR_TIMEOUT_MS >= HOLD_SECONDS * 1000) {
  throw new Error("the facilitator timeout leaves no room inside HOLD_SECONDS");
}

// Public Base endpoints for the look-up, asked in order. They rate-limit Workers in bursts; a
// look-up none of them answers leaves the payment open, and the buyer's next request asks again.
const LOOKUP_RPCS = [
  "https://base-rpc.publicnode.com",
  "https://base.gateway.tenderly.co",
  "https://mainnet.base.org",
  "https://base.drpc.org",
];

let app;

export async function onRequest(context) {
  const { CDP_API_KEY_ID: id, CDP_API_KEY_SECRET: secret, VERIFICATION_DB: db } = context.env;
  if (!id || !secret || !db) {
    return Response.json(
      { error: "paid endpoints are not configured yet; the free Agent API is at /api/v1" },
      { status: 503 },
    );
  }
  app ??= createApp({
    payTo: TREASURY_SAFE,
    facilitator: new HTTPFacilitatorClient({
      ...createFacilitatorConfig(id, secret),
      timeoutMs: FACILITATOR_TIMEOUT_MS,
    }),
    // Fee payments reach the same Safe and are kept in the same database: a transaction that
    // already paid a fee does not also buy an answer here.
    payments: d1Payments(db, FEE_PAYMENTS),
    findTransfer: baseTransfers({ rpcs: LOOKUP_RPCS }),
    onUnavailable: (error) => console.error("x402 facilitator: getSupported failed", error),
  });
  return app.fetch(context.request, context.env, context);
}
