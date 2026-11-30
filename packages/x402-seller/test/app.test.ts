import assert from "node:assert/strict";
import { describe, it } from "node:test";

import type { FacilitatorClient } from "@x402/core/server";

import { AGENT_PRICE, createApp, routes } from "../src/app.ts";

const PAY_TO = "0x4d9be214f71b391574a3A8dbE145AeF142eB0c13";

/** A facilitator that supports exact payments on Base and never settles anything. */
const facilitator = {
  getSupported: () =>
    Promise.resolve({
      kinds: [{ x402Version: 2, scheme: "exact", network: "eip155:8453" }],
      extensions: ["bazaar"],
      signers: {},
    }),
  verify: () => Promise.reject(new Error("not in this test")),
  settle: () => Promise.reject(new Error("not in this test")),
} as unknown as FacilitatorClient;

function decode(header: string | null): Record<string, unknown> {
  assert.ok(header, "PAYMENT-REQUIRED header");
  return JSON.parse(Buffer.from(header, "base64").toString("utf8")) as Record<string, unknown>;
}

describe("ARL's paid x402 endpoint", () => {
  it("asks for 0.01 USDC on Base, paid to the Treasury Safe, before it answers", async () => {
    let upstream = 0;
    const app = createApp({
      payTo: PAY_TO,
      facilitator,
      fetch: () => {
        upstream++;
        return Promise.resolve(new Response("{}"));
      },
    });
    const res = await app.request("https://arlcoin.io/api/x402/agents/1221687");
    assert.equal(res.status, 402);
    assert.equal(upstream, 0, "nothing is read before payment");
    const required = decode(res.headers.get("PAYMENT-REQUIRED"));
    const accepts = required.accepts as Record<string, unknown>[];
    assert.equal(accepts.length, 1);
    const [option] = accepts;
    assert.ok(option);
    assert.equal(option.scheme, "exact");
    assert.equal(option.network, "eip155:8453");
    assert.equal(String(option.payTo).toLowerCase(), PAY_TO.toLowerCase());
    // 0.01 USDC with 6 decimals.
    assert.equal(option.amount, "10000");
    const ext = required.extensions as Record<string, unknown> | undefined;
    assert.ok(ext && "bazaar" in ext, "the Bazaar discovery extension is declared");
  });

  it("declares one discoverable route with a short description and the price", () => {
    const r = routes({ payTo: PAY_TO })["GET /api/x402/agents/:id"];
    assert.equal(r.accepts.price, AGENT_PRICE);
    assert.ok(r.description.length <= 500);
    assert.ok("bazaar" in r.extensions);
  });

  it("leaves other paths alone", async () => {
    const app = createApp({ payTo: PAY_TO, facilitator });
    const res = await app.request("https://arlcoin.io/api/x402/nothing");
    assert.equal(res.status, 404);
  });
});
