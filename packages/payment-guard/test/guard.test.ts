import assert from "node:assert/strict";
import { describe, it } from "node:test";

import {
  ArlPaymentRefused,
  arlMppAuthorize,
  arlPaymentGuard,
  checkPayee,
  type ArlDecision,
} from "../src/index.ts";

const GOOD = "0x69CF9b31076E6d4F581A79045eBAbc624E3cd4bf";
const BAD = "0x1111111111111111111111111111111111111111";
const NONE = "0x2222222222222222222222222222222222222222";

function fakeApi() {
  const calls: string[] = [];
  const reply = (body: unknown, status = 200) =>
    Promise.resolve(new Response(JSON.stringify(body), { status }));
  const fetchFn = ((url: string | URL) => {
    const u = String(url);
    calls.push(u);
    if (u.endsWith(`/by-wallet/${GOOD}`)) return reply({ agents: [{ agentId: "1" }] });
    if (u.endsWith(`/by-wallet/${BAD}`)) return reply({ agents: [{ agentId: "2" }] });
    if (u.includes("/by-wallet/")) return reply({ agents: [] });
    if (u.endsWith("/agents/1/score")) return reply({ score_bps: 10000 });
    if (u.endsWith("/agents/2/score")) return reply({ score_bps: 4000 });
    return reply({ error: "not found" }, 404);
  }) as typeof fetch;
  return { calls, fetchFn };
}

const req = (payTo: string, amount: string, network = "eip155:8453") => ({
  network,
  payTo,
  amount,
  asset: "0x833589fCD6eDb6E08f4c7C32D4f71b54bdA02913",
});

describe("ARL payment guard", () => {
  it("pays a seller whose verified score passes and links the public proof", async () => {
    const { fetchFn } = fakeApi();
    const d = await checkPayee(req(GOOD, "5000000"), { fetch: fetchFn });
    assert.equal(d.approve, true);
    assert.equal(d.scoreBps, 10000);
    assert.equal(d.proof, "https://arlcoin.io/agent/?id=1");
  });

  it("refuses a seller whose verified score is too low", async () => {
    const { fetchFn } = fakeApi();
    const d = await checkPayee(req(BAD, "10"), { fetch: fetchFn });
    assert.equal(d.approve, false);
    assert.equal(d.scoreBps, 4000);
  });

  it("pays an unknown seller only up to the small limit", async () => {
    const { fetchFn } = fakeApi();
    assert.equal((await checkPayee(req(NONE, "10000"), { fetch: fetchFn })).approve, true);
    assert.equal((await checkPayee(req(NONE, "10001"), { fetch: fetchFn })).approve, false);
    assert.equal(
      (await checkPayee(req(NONE, "1"), { fetch: fetchFn, maxUnknownAmount: 0n })).approve,
      false,
    );
  });

  it("does not look up sellers off Base", async () => {
    const { calls, fetchFn } = fakeApi();
    const d = await checkPayee(req(GOOD, "1", "eip155:137"), { fetch: fetchFn });
    assert.equal(d.scoreBps, null);
    assert.equal(calls.length, 0);
  });

  it("approves a payment only when every offered requirement passes", async () => {
    const { fetchFn } = fakeApi();
    const seen: ArlDecision[] = [];
    const guard = arlPaymentGuard({ fetch: fetchFn, onDecision: (d) => seen.push(d) });
    assert.equal(await guard([req(GOOD, "5000000")]), true);
    assert.equal(await guard([req(GOOD, "5000000"), req(BAD, "1")]), false);
    assert.equal(await guard([]), false);
    assert.equal(seen.length, 3);
  });
});

describe("ARL authorize hook for mppx", () => {
  it("lets a passing seller through and refuses a failing one before signing", async () => {
    const { fetchFn } = fakeApi();
    const authorize = arlMppAuthorize({ fetch: fetchFn });
    const plan = (recipient: string | undefined, network = "eip155:4217") => ({
      requirement: { network, amount: 5000000n, recipient },
    });
    const approved = await authorize(plan(GOOD));
    assert.equal(approved, undefined);
    await assert.rejects(authorize(plan(BAD)), ArlPaymentRefused);
    await assert.rejects(authorize(plan(undefined, "stripe")), ArlPaymentRefused);
  });

  it("stays on Base when anyEvmChain is false", async () => {
    const { calls, fetchFn } = fakeApi();
    const authorize = arlMppAuthorize({ fetch: fetchFn, anyEvmChain: false });
    await assert.rejects(
      authorize({ requirement: { network: "eip155:4217", amount: 5000000n, recipient: GOOD } }),
      ArlPaymentRefused,
    );
    assert.equal(calls.length, 0);
  });
});
