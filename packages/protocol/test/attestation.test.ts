import { strict as assert } from "node:assert";
import { describe, it } from "node:test";

import { privateKeyToAccount } from "viem/accounts";
import type { Address } from "viem";

import {
  ATTESTATION_VERSION,
  VERDICT_TYPES,
  decideVerdict,
  parseSignedVerdict,
  verdictDomain,
  type SignedVerdict,
  type Verdict,
  type VerdictRules,
} from "../src/attestation.ts";

const EVAL = "0x752B276908cBAd2646144d5363Af89690682Fc29" as Address;
const KEYS = [
  "0x59c6995e998f97a5a0044966f0945389dc9e86dae88c7a8412f4603b6b78690d",
  "0x5de4111afa1a4b94908f83103eb1f1706367c2e68ca870fc3fb9a804cdab365a",
  "0x7c852118294e51e653712a81e05800f419141751be58f605c371e15141b007a6",
] as const;
const accounts = KEYS.map((k) => privateKeyToAccount(k));
const H = (n: number): `0x${string}` => `0x${n.toString(16).padStart(64, "0")}`;

const base: Verdict = {
  requestId: H(1),
  specHash: H(2),
  deliverable: H(3),
  approve: true,
  evidence: H(4),
  issuedAt: 1_800_000_000n,
};

async function sign(
  i: number,
  over: Partial<Verdict> = {},
  evaluator = EVAL,
): Promise<SignedVerdict> {
  const verdict = { ...base, ...over };
  const acc = accounts[i];
  if (!acc) throw new Error("no account");
  const signature = await acc.signTypedData({
    domain: verdictDomain(8453, evaluator),
    types: VERDICT_TYPES,
    primaryType: "Verdict",
    message: verdict,
  });
  return {
    version: ATTESTATION_VERSION,
    chainId: 8453,
    evaluator,
    verdict,
    signer: acc.address,
    signature,
  };
}

const rules: VerdictRules = {
  chainId: 8453,
  evaluator: EVAL,
  requestId: H(1),
  specHash: H(2),
  deliverable: H(3),
  threshold: 2,
  minStake: 100n,
};
const staked = () => Promise.resolve(300n);

describe("arl-attestation/1", () => {
  it("approves once the threshold of staked signers agrees", async () => {
    const d = await decideVerdict([await sign(0), await sign(1)], rules, staked);
    assert.equal(d.outcome, "approved");
    assert.equal(d.approvals.length, 2);
  });

  it("stays undecided below the threshold and rejects when rejections reach it", async () => {
    assert.equal((await decideVerdict([await sign(0)], rules, staked)).outcome, "undecided");
    const r = await decideVerdict(
      [await sign(0, { approve: false }), await sign(1, { approve: false })],
      rules,
      staked,
    );
    assert.equal(r.outcome, "rejected");
  });

  it("counts one vote per signer and ignores a signer who signed both ways", async () => {
    const d = await decideVerdict(
      [await sign(0), await sign(0), await sign(1), await sign(1, { approve: false })],
      rules,
      staked,
    );
    assert.equal(d.outcome, "undecided");
    assert.ok(d.ignored.some((i) => i.reason === "signed both ways"));
  });

  it("ignores signatures about another request, evaluator, a forged signer or low stake", async () => {
    const other = await sign(0, { deliverable: H(9) });
    const otherEval = await sign(1, {}, "0x0000000000000000000000000000000000000001");
    const forged = { ...(await sign(2)), signer: accounts[0]?.address ?? "0x" };
    const d = await decideVerdict([other, otherEval, forged], rules, staked);
    assert.equal(d.outcome, "undecided");
    assert.deepEqual(
      d.ignored.map((i) => i.reason).sort(),
      ["about another request", "bad signature", "other chain or evaluator"].sort(),
    );
    const low = await decideVerdict([await sign(0), await sign(1)], rules, () =>
      Promise.resolve(99n),
    );
    assert.equal(low.outcome, "undecided");
  });

  it("ignores signatures older than notBefore", async () => {
    const d = await decideVerdict(
      [await sign(0), await sign(1)],
      { ...rules, notBefore: 1_900_000_000n },
      staked,
    );
    assert.equal(d.outcome, "undecided");
  });

  it("parses issuedAt sent as a JSON string or number and refuses a malformed verdict", async () => {
    const s = await sign(0);
    const json = JSON.parse(
      JSON.stringify(s, (_, v: unknown) => (typeof v === "bigint" ? v.toString() : v)),
    ) as unknown;
    assert.equal(parseSignedVerdict(json).verdict.issuedAt, 1_800_000_000n);
    assert.throws(() => parseSignedVerdict({ ...s, version: "x" }));
    assert.throws(() => parseSignedVerdict({ ...s, verdict: { ...s.verdict, specHash: "0x12" } }));
  });
});
