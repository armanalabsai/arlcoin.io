import assert from "node:assert/strict";
import { Buffer } from "node:buffer";
import { describe, it } from "node:test";
import {
  canonicalJson,
  checkPayment,
  curve,
  inputHash,
  keccak256,
  recoverPersonalSign,
} from "./check.mjs";

const { N, G, mod, inv, mul } = curve;
const hex = (b) => Buffer.from(b).toString("hex");
const be32 = (n) => n.toString(16).padStart(64, "0");

/** A test key: its address and an EIP-191 personal_sign with a fixed nonce (tests only). */
function account(seed) {
  const d = mod(BigInt(`0x${hex(keccak256(Buffer.from(seed)))}`), N);
  const pub = mul(G, d);
  const address = `0x${hex(keccak256(Buffer.from(be32(pub[0]) + be32(pub[1]), "hex"))).slice(24)}`;
  const signMessage = (message) => {
    const msg = Buffer.from(message, "utf8");
    const digest = keccak256(
      Buffer.concat([Buffer.from(`\x19Ethereum Signed Message:\n${msg.length}`), msg]),
    );
    const e = mod(BigInt(`0x${hex(digest)}`), N);
    const k = mod(BigInt(`0x${hex(keccak256(Buffer.concat([Buffer.from(seed), digest])))}`), N);
    const R = mul(G, k);
    const r = mod(R[0], N);
    let s = mod(inv(k, N) * (e + r * d), N);
    let v = Number(R[1] & 1n);
    if (s > N / 2n) {
      s = N - s;
      v ^= 1;
    }
    return `0x${be32(r)}${be32(s)}${(27 + v).toString(16)}`;
  };
  return { address, signMessage };
}

const doctor = account("x402-doctor test signer");
const guard = account("presign-guard test signer");

const REQUEST = {
  preflight: {
    route: "GET /api/v1/preflight",
    input: { url: "https://402.com.tr/api/paid", max_usd: "0.05" },
  },
  guard: {
    route: "POST /v1/check",
    input: {
      type: "evm",
      origin: "https://402.com.tr",
      typedData: { primaryType: "TransferWithAuthorization" },
    },
  },
};

function signed(key, body, { route, input }) {
  const receipt = {
    request_id: "6f1c2a4e-0b7d-4c1e-9a55-3d2f8e7b9c01",
    route,
    input_sha256: inputHash(route, input),
    signed_at: "2026-12-11T18:00:00.000Z",
    signer: key.address,
    algorithm: "eip191-canonical-json-v1",
  };
  const signature = key.signMessage(canonicalJson({ ...body, receipt }));
  return { ...body, receipt: { ...receipt, signature } };
}

const goodPreflight = () =>
  signed(
    doctor,
    { verdict: "go", safe_to_pay: true, summary: "OK to pay: $0.02 on Base." },
    REQUEST.preflight,
  );
const goodGuard = () => signed(guard, { verdict: "green", reasons: [] }, REQUEST.guard);
const SIGNERS = { preflight: doctor.address, guard: guard.address };

describe("fizzl guard check", () => {
  it("recovers the authority from Fizzl's published signer certificate", () => {
    const message =
      "fizzl receipt signer\nservice: presign-guard\nsigner: 0xf084Ea47Ca4D99BB4De3ECB0332b316bE6521EaE\nvalid_from: 2026-09-27";
    const signature =
      "0xd6905ffe802d8578e09c4f8a9bb6bb0e2492ac9c9ce338d26a3a25b9328493d34b6e5b05c9f8fa649972ce37a56c22814e95d9451bdd3ffe16dff0af2ccfc97b1b";
    assert.equal(
      recoverPersonalSign(message, signature),
      "0x6b0f4651ed42893ab58139938175e4a69f175f25",
    );
  });

  it("computes keccak-256 of the empty string", () => {
    assert.equal(
      hex(keccak256(Buffer.alloc(0))),
      "c5d2460186f7233c927e7db2dcc703c0e500b653ca82273b7bfad8045d85a470",
    );
  });

  it("escapes non-ASCII and sorts keys like Fizzl's canonical JSON", () => {
    assert.equal(canonicalJson({ b: 1, a: "ü", c: undefined }), '{"a":"\\u00fc","b":1}');
  });

  it("passes two signed go answers for the requests made", () => {
    const r = checkPayment(REQUEST, goodPreflight(), goodGuard(), SIGNERS);
    assert.equal(r.ok, true, JSON.stringify(r.checks));
  });

  it("stops on orange or red from the guard, and on caution from the doctor", () => {
    for (const verdict of ["orange", "red"]) {
      const g = signed(guard, { verdict, reasons: ["x"] }, REQUEST.guard);
      assert.equal(checkPayment(REQUEST, goodPreflight(), g, SIGNERS).ok, false);
    }
    const p = signed(doctor, { verdict: "caution", safe_to_pay: false }, REQUEST.preflight);
    assert.equal(checkPayment(REQUEST, p, goodGuard(), SIGNERS).ok, false);
  });

  it("refuses a changed verdict, another signer and an answer for another request", () => {
    const flipped = goodGuard();
    flipped.reasons = ["edited after signing"];
    assert.equal(
      checkPayment(REQUEST, goodPreflight(), flipped, SIGNERS).checks.guard_signed_by_pinned_signer,
      false,
    );

    const other = signed(account("someone else"), { verdict: "green", reasons: [] }, REQUEST.guard);
    assert.equal(checkPayment(REQUEST, goodPreflight(), other, SIGNERS).ok, false);

    const moved = JSON.parse(JSON.stringify(REQUEST));
    moved.guard.input.origin = "https://elsewhere.example";
    const r = checkPayment(moved, goodPreflight(), goodGuard(), SIGNERS);
    assert.equal(r.checks.guard_input_matches, false);
    assert.equal(r.ok, false);
  });

  it("refuses missing or malformed files", () => {
    assert.equal(checkPayment(null, null, null, SIGNERS).ok, false);
    assert.equal(checkPayment(REQUEST, {}, { verdict: "green" }, SIGNERS).ok, false);
  });
});
