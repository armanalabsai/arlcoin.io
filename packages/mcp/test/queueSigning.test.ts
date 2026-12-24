// What the queue refuses to store as a signed verdict: one about another spec than the request's,
// one for a request whose spec no validator can run, one dated outside the request's life, and an
// older verdict sent again over a newer one.

import { strict as assert } from "node:assert";
import { describe, it } from "node:test";

import { privateKeyToAccount } from "viem/accounts";

import {
  ATTESTATION_VERSION,
  BASE_MAINNET_TASK_DEPLOYMENTS,
  VERDICT_TYPES,
  verdictDomain,
} from "../../protocol/src/index.ts";
import { nodeTestSpec, specHash } from "../../verifier/src/index.ts";
import { VERDICT_CLOCK_SKEW_SECONDS, handleQueue, memoryStore } from "../src/queue.ts";

const H = (n: number): `0x${string}` => `0x${n.toString(16).padStart(64, "0")}`;
const EVAL = BASE_MAINNET_TASK_DEPLOYMENTS.ARL.evaluator;
const validator = privateKeyToAccount(
  "0x59c6995e998f97a5a0044966f0945389dc9e86dae88c7a8412f4603b6b78690d",
);
const NOW = 1_800_000_000;
const SPEC = nodeTestSpec({
  repository: "https://github.com/armanalabsai/arlcoin.io",
  commit: "0".repeat(40),
});
const SPEC_HASH = specHash(SPEC);

const call = (method: string, path: string, body?: unknown) =>
  new Request(`https://arlcoin.io${path}`, {
    method,
    ...(body === undefined ? {} : { body: JSON.stringify(body) }),
  });

async function signed(
  over: { specHash?: `0x${string}`; approve?: boolean; issuedAt?: number } = {},
) {
  const verdict = {
    requestId: H(1),
    specHash: over.specHash ?? SPEC_HASH,
    deliverable: H(3),
    approve: over.approve ?? true,
    evidence: H(4),
    issuedAt: BigInt(over.issuedAt ?? NOW),
  };
  const signature = await validator.signTypedData({
    domain: verdictDomain(8453, EVAL),
    types: VERDICT_TYPES,
    primaryType: "Verdict",
    message: verdict,
  });
  return {
    version: ATTESTATION_VERSION,
    chainId: 8453,
    evaluator: EVAL,
    verdict: { ...verdict, issuedAt: verdict.issuedAt.toString() },
    signer: validator.address,
    signature,
  };
}

async function opened(spec: unknown = SPEC) {
  const store = memoryStore();
  const res = await handleQueue(
    call("POST", "/api/v1/requests", { requestId: H(1), spec, deliverable: H(3) }),
    store,
    NOW,
  );
  assert.equal(res.status, 201);
  const post = async (b: unknown, at = NOW) => {
    const r = await handleQueue(call("POST", `/api/v1/requests/${H(1)}/signatures`, b), store, at);
    return { status: r.status, text: await r.text() };
  };
  const stored = async () => {
    const r = await handleQueue(call("GET", `/api/v1/requests/${H(1)}`), store, NOW);
    return ((await r.json()) as { signatures: { verdict: { approve: boolean } }[] }).signatures;
  };
  return { post, stored };
}

describe("signed verdicts the queue refuses", () => {
  it("stores a verdict about the request's own spec", async () => {
    const { post, stored } = await opened();
    assert.equal((await post(await signed())).status, 200);
    assert.equal((await stored()).length, 1);
  });

  it("refuses a verdict whose specHash is not the hash of the request's spec", async () => {
    const { post, stored } = await opened();
    const res = await post(await signed({ specHash: H(2) }));
    assert.equal(res.status, 400);
    assert.match(res.text, /specHash/);
    assert.equal((await stored()).length, 0);
  });

  it("refuses every verdict for a request whose spec is not a valid arl-reexec/1 spec", async () => {
    const { post, stored } = await opened({ version: "arl-task/1", note: "not runnable" });
    const res = await post(await signed());
    assert.equal(res.status, 400);
    assert.match(res.text, /spec/);
    assert.equal((await stored()).length, 0);
  });

  it("refuses a verdict dated before the request or ahead of the queue's clock", async () => {
    const { post, stored } = await opened();
    const early = await post(await signed({ issuedAt: NOW - VERDICT_CLOCK_SKEW_SECONDS - 1 }));
    assert.equal(early.status, 400);
    assert.match(early.text, /issuedAt/);
    const late = await post(await signed({ issuedAt: NOW + VERDICT_CLOCK_SKEW_SECONDS + 1 }));
    assert.equal(late.status, 400);
    assert.match(late.text, /issuedAt/);
    assert.equal((await stored()).length, 0);
    assert.equal(
      (await post(await signed({ issuedAt: NOW - VERDICT_CLOCK_SKEW_SECONDS }))).status,
      200,
    );
  });

  it("does not let an older verdict replace the signer's newer one", async () => {
    const { post, stored } = await opened();
    const at = NOW + 100;
    assert.equal(
      (await post(await signed({ issuedAt: NOW + 50, approve: false }), at)).status,
      200,
    );
    const replay = await post(await signed({ issuedAt: NOW + 10, approve: true }), at);
    assert.equal(replay.status, 409);
    assert.equal((await stored())[0]?.verdict.approve, false);
    // A newer verdict of the same signer still replaces the stored one.
    assert.equal((await post(await signed({ issuedAt: NOW + 60, approve: true }), at)).status, 200);
    assert.equal((await stored())[0]?.verdict.approve, true);
  });
});
