import { strict as assert } from "node:assert";
import { describe, it } from "node:test";

import { ml_dsa87 } from "@noble/post-quantum/ml-dsa.js";
import { bytesToHex, hexToBytes, type Address, type Hex } from "viem";
import { privateKeyToAccount } from "viem/accounts";

import {
  ATTESTATION_VERSION,
  VERDICT_TYPES,
  checkPostQuantum,
  decideVerdict,
  parseSignedVerdict,
  verdictDigest,
  verdictDomain,
  type SignedVerdict,
  type Verdict,
  type VerdictRules,
} from "../src/attestation.ts";
import {
  PQ_PUBLIC_KEY_BYTES,
  PQ_SIGNATURE_BYTES,
  checkPostQuantumProof,
  parsePostQuantumProof,
  pqKeyBindingMessage,
  pqKeygen,
  pqSignDigest,
  type PostQuantumKey,
} from "../src/postQuantum.ts";

const EVAL = "0x752B276908cBAd2646144d5363Af89690682Fc29" as Address;
const KEYS = [
  "0x59c6995e998f97a5a0044966f0945389dc9e86dae88c7a8412f4603b6b78690d",
  "0x5de4111afa1a4b94908f83103eb1f1706367c2e68ca870fc3fb9a804cdab365a",
] as const;
const accounts = KEYS.map((k) => privateKeyToAccount(k));
const pqKeys = [pqKeygen(new Uint8Array(32).fill(1)), pqKeygen(new Uint8Array(32).fill(2))];
const H = (n: number): Hex => `0x${n.toString(16).padStart(64, "0")}`;

const base: Verdict = {
  requestId: H(1),
  specHash: H(2),
  deliverable: H(3),
  approve: true,
  evidence: H(4),
  issuedAt: 1_800_000_000n,
};

const rules: VerdictRules = {
  chainId: 8453,
  evaluator: EVAL,
  requestId: H(1),
  specHash: H(2),
  deliverable: H(3),
  threshold: 1,
  minStake: 1n,
};
const staked = () => Promise.resolve(10n);

async function sign(i: number, pqKey: PostQuantumKey | null): Promise<SignedVerdict> {
  const acc = accounts[i];
  if (!acc) throw new Error("no account");
  const signature = await acc.signTypedData({
    domain: verdictDomain(8453, EVAL),
    types: VERDICT_TYPES,
    primaryType: "Verdict",
    message: base,
  });
  const signed: SignedVerdict = {
    version: ATTESTATION_VERSION,
    chainId: 8453,
    evaluator: EVAL,
    verdict: base,
    signer: acc.address,
    signature,
  };
  if (pqKey === null) return signed;
  return {
    ...signed,
    pq: {
      publicKey: pqKey.publicKey,
      signature: pqSignDigest(pqKey.secretKey, verdictDigest(8453, EVAL, base)),
      binding: await acc.signMessage({
        message: pqKeyBindingMessage(acc.address, pqKey.publicKey),
      }),
    },
  };
}

describe("arl-pq/1", () => {
  it("makes ML-DSA-87 keys of the FIPS 204 sizes, the same from the same seed", () => {
    const k = pqKeys[0];
    assert.equal(hexToBytes(k?.publicKey ?? "0x").length, PQ_PUBLIC_KEY_BYTES);
    assert.deepEqual(pqKeygen(new Uint8Array(32).fill(1)), k);
    assert.notEqual(pqKeygen().publicKey, k?.publicKey);
    assert.throws(() => pqKeygen(new Uint8Array(16)), /32 bytes/);
  });

  it("verifies a verdict signed with both keys", async () => {
    const s = await sign(0, pqKeys[0] ?? null);
    assert.equal(hexToBytes(s.pq?.signature ?? "0x").length, PQ_SIGNATURE_BYTES);
    assert.equal(await checkPostQuantum(s), true);
    // The JSON a validator posts parses back to the same proof.
    const parsed = parseSignedVerdict(
      JSON.parse(
        JSON.stringify({
          ...s,
          verdict: { ...s.verdict, issuedAt: s.verdict.issuedAt.toString() },
        }),
      ),
    );
    assert.deepEqual(parsed.pq, s.pq);
    assert.equal(await checkPostQuantum(parsed), true);
  });

  it("refuses a proof for another verdict, key, address or context", async () => {
    const s = await sign(0, pqKeys[0] ?? null);
    const pq = s.pq;
    if (!pq) assert.fail("no proof");
    const digest = verdictDigest(8453, EVAL, base);
    // Another verdict.
    assert.equal(await checkPostQuantum({ ...s, verdict: { ...base, approve: false } }), false);
    // Another ML-DSA key under the same binding.
    assert.equal(
      await checkPostQuantumProof(
        { ...pq, publicKey: pqKeys[1]?.publicKey ?? "0x" },
        s.signer,
        digest,
      ),
      false,
    );
    // Bound by another address.
    assert.equal(await checkPostQuantumProof(pq, accounts[1]?.address ?? EVAL, digest), false);
    // An ML-DSA signature made without the arl-pq/1 context.
    const plain = bytesToHex(
      ml_dsa87.sign(hexToBytes(digest), hexToBytes(pqKeys[0]?.secretKey ?? "0x")),
    );
    assert.equal(await checkPostQuantumProof({ ...pq, signature: plain }, s.signer, digest), false);
  });

  it("rejects a malformed proof when parsing", async () => {
    const s = await sign(0, pqKeys[0] ?? null);
    const pq = s.pq;
    if (!pq) assert.fail("no proof");
    assert.equal(parsePostQuantumProof({ ...pq, signature: "0x00" }), null);
    assert.equal(parsePostQuantumProof({ ...pq, publicKey: pq.signature }), null);
    assert.equal(parsePostQuantumProof("x"), null);
    assert.throws(
      () => parseSignedVerdict({ ...s, pq: { ...pq, binding: "0x1234" } }),
      /post-quantum/,
    );
  });

  it("counts post-quantum signers, voids a forged proof and can require one", async () => {
    const both = await sign(0, pqKeys[0] ?? null);
    const classic = await sign(1, null);
    const d = await decideVerdict([both, classic], { ...rules, threshold: 2 }, staked);
    assert.equal(d.outcome, "approved");
    assert.deepEqual(d.postQuantum, [both.signer]);

    const required = await decideVerdict(
      [both, classic],
      { ...rules, threshold: 2, requirePostQuantum: true },
      staked,
    );
    assert.equal(required.outcome, "undecided");
    assert.deepEqual(required.approvals, [both.signer]);
    assert.ok(required.ignored.some((i) => i.reason === "no post-quantum signature"));

    // The ML-DSA part of signer 1's vote is signer 0's: the whole vote is ignored.
    const forged = { ...(await sign(1, null)), pq: both.pq };
    const f = await decideVerdict([forged], rules, staked);
    assert.equal(f.outcome, "undecided");
    assert.ok(f.ignored.some((i) => i.reason === "bad post-quantum signature"));
  });
});
