// Two signed Fizzl answers about one x402 payment, checked offline before the money moves.
//
//   PREFLIGHT_SIGNER=0x.. GUARD_SIGNER=0x.. \
//     node check.mjs <request.json> <preflight.json> <guard.json> <result.json>
//
// x402 Doctor answers "is this endpoint safe to pay?" (GET /api/v1/preflight) and presign-guard
// answers "is this exact signature safe to give?" (POST /v1/check). Each answer carries a receipt
// signed with EIP-191 personal_sign over the canonical JSON of the answer without
// `receipt.signature` (profile js-json-stringify-sorted-utf16-ascii-v1), and binds the request by
// the SHA-256 of the canonical {route, input}. This check confirms, with no network and no
// dependencies, that the pinned signers signed exactly these answers for exactly the requests in
// request.json, and that both say go: x402 Doctor "go" with safe_to_pay, presign-guard "green".
// Orange and red from the guard, and caution or no_go from the doctor, stop the payment.

import { Buffer } from "node:buffer";
import { createHash } from "node:crypto";
import { readFileSync, writeFileSync } from "node:fs";
import { pathToFileURL } from "node:url";

// ---- canonical JSON, as Fizzl's src/receipt.js writes it -------------------------------------

export function canonicalJson(value) {
  const ascii = (s) =>
    JSON.stringify(s).replace(
      /[\u007f-￿]/g,
      (c) => `\\u${c.charCodeAt(0).toString(16).padStart(4, "0")}`,
    );
  const walk = (v) => {
    if (v === null || typeof v !== "object")
      return v === undefined ? undefined : typeof v === "string" ? ascii(v) : JSON.stringify(v);
    if (Array.isArray(v)) return `[${v.map((x) => walk(x) ?? "null").join(",")}]`;
    const parts = Object.keys(v)
      .sort()
      .flatMap((k) => {
        const inner = walk(v[k]);
        return inner === undefined ? [] : [`${ascii(k)}:${inner}`];
      });
    return `{${parts.join(",")}}`;
  };
  return walk(value);
}

const sha256 = (s) => createHash("sha256").update(s).digest("hex");
export const inputHash = (route, input) => sha256(canonicalJson({ route, input: input ?? {} }));

// ---- keccak-256 ------------------------------------------------------------------------------

const MASK = (1n << 64n) - 1n;
const ROT = [
  0, 1, 62, 28, 27, 36, 44, 6, 55, 20, 3, 10, 43, 25, 39, 41, 45, 15, 21, 8, 18, 2, 61, 56, 14,
].map(BigInt);
const RC = (() => {
  const out = [];
  let r = 1;
  for (let i = 0; i < 24; i++) {
    let c = 0n;
    for (let j = 0; j < 7; j++) {
      if (r & 1) c |= 1n << BigInt((1 << j) - 1);
      r = r & 0x80 ? ((r << 1) ^ 0x71) & 0xff : (r << 1) & 0xff;
    }
    out.push(c);
  }
  return out;
})();
const rotl = (x, n) => (n === 0n ? x : ((x << n) | (x >> (64n - n))) & MASK);

function keccakF(a) {
  for (let round = 0; round < 24; round++) {
    const c = [0, 1, 2, 3, 4].map((x) => a[x] ^ a[x + 5] ^ a[x + 10] ^ a[x + 15] ^ a[x + 20]);
    for (let x = 0; x < 5; x++) {
      const d = c[(x + 4) % 5] ^ rotl(c[(x + 1) % 5], 1n);
      for (let y = 0; y < 25; y += 5) a[x + y] ^= d;
    }
    const b = new Array(25);
    for (let x = 0; x < 5; x++)
      for (let y = 0; y < 5; y++)
        b[y + 5 * ((2 * x + 3 * y) % 5)] = rotl(a[x + 5 * y], ROT[x + 5 * y]);
    for (let x = 0; x < 5; x++)
      for (let y = 0; y < 25; y += 5)
        a[x + y] = b[x + y] ^ (~b[((x + 1) % 5) + y] & MASK & b[((x + 2) % 5) + y]);
    a[0] ^= RC[round];
  }
}

export function keccak256(bytes) {
  const rate = 136;
  const padded = new Uint8Array(Math.floor(bytes.length / rate) * rate + rate);
  padded.set(bytes);
  padded[bytes.length] ^= 0x01;
  padded[padded.length - 1] ^= 0x80;
  const a = new Array(25).fill(0n);
  for (let off = 0; off < padded.length; off += rate) {
    for (let i = 0; i < rate / 8; i++) {
      let lane = 0n;
      for (let k = 7; k >= 0; k--) lane = (lane << 8n) | BigInt(padded[off + i * 8 + k]);
      a[i] ^= lane;
    }
    keccakF(a);
  }
  const out = new Uint8Array(32);
  for (let i = 0; i < 4; i++)
    for (let k = 0; k < 8; k++) out[i * 8 + k] = Number((a[i] >> BigInt(8 * k)) & 0xffn);
  return out;
}

// ---- secp256k1 public-key recovery -----------------------------------------------------------

const P = 2n ** 256n - 2n ** 32n - 977n;
const N = 0xfffffffffffffffffffffffffffffffebaaedce6af48a03bbfd25e8cd0364141n;
const G = [
  0x79be667ef9dcbbac55a06295ce870b07029bfcdb2dce28d959f2815b16f81798n,
  0x483ada7726a3c4655da4fbfc0e1108a8fd17b448a68554199c47d08ffb10d4b8n,
];
const mod = (a, m) => ((a % m) + m) % m;
function inv(a, m) {
  let [r0, r1, s0, s1] = [mod(a, m), m, 1n, 0n];
  while (r1 !== 0n) {
    const q = r0 / r1;
    [r0, r1] = [r1, r0 - q * r1];
    [s0, s1] = [s1, s0 - q * s1];
  }
  if (r0 !== 1n) throw new Error("no inverse");
  return mod(s0, m);
}
function pow(b, e, m) {
  let r = 1n;
  b = mod(b, m);
  for (; e > 0n; e >>= 1n, b = (b * b) % m) if (e & 1n) r = (r * b) % m;
  return r;
}
function add(p1, p2) {
  if (p1 === null) return p2;
  if (p2 === null) return p1;
  const [x1, y1] = p1;
  const [x2, y2] = p2;
  if (x1 === x2 && mod(y1 + y2, P) === 0n) return null;
  const l =
    x1 === x2 && y1 === y2
      ? mod(3n * x1 * x1 * inv(2n * y1, P), P)
      : mod((y2 - y1) * inv(x2 - x1, P), P);
  const x3 = mod(l * l - x1 - x2, P);
  return [x3, mod(l * (x1 - x3) - y1, P)];
}
function mul(point, k) {
  let r = null;
  for (let q = point; k > 0n; k >>= 1n, q = add(q, q)) if (k & 1n) r = add(r, q);
  return r;
}
const hex = (bytes) => Buffer.from(bytes).toString("hex");
const big = (bytes) => BigInt(`0x${hex(bytes) || "0"}`);
const be32 = (n) => Buffer.from(n.toString(16).padStart(64, "0"), "hex");

/** The address that signed `message` with EIP-191 personal_sign, or null. */
export function recoverPersonalSign(message, signature) {
  const sig = Buffer.from(String(signature).replace(/^0x/, ""), "hex");
  if (sig.length !== 65) return null;
  const r = big(sig.subarray(0, 32));
  const s = big(sig.subarray(32, 64));
  let v = sig[64];
  if (v >= 27) v -= 27;
  if (v > 1 || r <= 0n || r >= N || s <= 0n || s >= N) return null;
  const msg = Buffer.from(message, "utf8");
  const digest = keccak256(
    Buffer.concat([Buffer.from(`\x19Ethereum Signed Message:\n${msg.length}`, "utf8"), msg]),
  );
  const y2 = mod(r ** 3n + 7n, P);
  let y = pow(y2, (P + 1n) / 4n, P);
  if (mod(y * y, P) !== y2) return null;
  if ((y & 1n) !== BigInt(v)) y = P - y;
  const rInv = inv(r, N);
  const e = mod(big(digest), N);
  const q = add(mul([r, y], mod(s * rInv, N)), mul(G, mod(-e * rInv, N)));
  if (q === null) return null;
  return `0x${hex(keccak256(Buffer.concat([be32(q[0]), be32(q[1])]))).slice(24)}`;
}

/** The curve's arithmetic, for tests that need to sign. */
export const curve = { P, N, G, mod, inv, mul };

// ---- the check -------------------------------------------------------------------------------

const isObject = (v) => v !== null && typeof v === "object" && !Array.isArray(v);
const sameAddress = (a, b) =>
  typeof a === "string" && typeof b === "string" && a.toLowerCase() === b.toLowerCase();

/** Checks one signed answer: the pinned signer signed it, for this route and input. */
export function checkAnswer(body, { signer, route, input }) {
  const receipt = isObject(body) && isObject(body.receipt) ? body.receipt : null;
  const out = {
    receipt_present: receipt !== null && typeof receipt.signature === "string",
    signed_by_pinned_signer: false,
    receipt_names_route: false,
    input_matches: false,
  };
  if (!out.receipt_present) return out;
  const rest = { ...receipt };
  delete rest.signature;
  let recovered;
  try {
    recovered = recoverPersonalSign(canonicalJson({ ...body, receipt: rest }), receipt.signature);
  } catch {
    recovered = null;
  }
  out.signed_by_pinned_signer =
    sameAddress(recovered, signer) && sameAddress(receipt.signer, signer);
  out.receipt_names_route = receipt.route === route;
  out.input_matches = receipt.input_sha256 === inputHash(route, input);
  return out;
}

export function checkPayment(request, preflight, guard, signers) {
  const shaped = isObject(request) && isObject(request.preflight) && isObject(request.guard);
  const pre = shaped
    ? checkAnswer(preflight, { signer: signers.preflight, ...request.preflight })
    : null;
  const grd = shaped ? checkAnswer(guard, { signer: signers.guard, ...request.guard }) : null;
  const checks = {
    request_well_formed: shaped,
    ...Object.fromEntries(Object.entries(pre ?? {}).map(([k, v]) => [`preflight_${k}`, v])),
    ...Object.fromEntries(Object.entries(grd ?? {}).map(([k, v]) => [`guard_${k}`, v])),
    preflight_says_go:
      isObject(preflight) && preflight.verdict === "go" && preflight.safe_to_pay === true,
    guard_says_green: isObject(guard) && guard.verdict === "green",
  };
  return {
    version: "fizzl-guard-check/1",
    ok: Object.values(checks).every(Boolean),
    checks,
    preflight_verdict: isObject(preflight) ? (preflight.verdict ?? null) : null,
    guard_verdict: isObject(guard) ? (guard.verdict ?? null) : null,
    preflight_request_id: isObject(preflight?.receipt)
      ? (preflight.receipt.request_id ?? null)
      : null,
    guard_request_id: isObject(guard?.receipt) ? (guard.receipt.request_id ?? null) : null,
  };
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  const paths = process.argv.slice(2);
  if (paths.length !== 4) {
    console.error(
      "usage: PREFLIGHT_SIGNER=0x.. GUARD_SIGNER=0x.. node check.mjs <request.json> <preflight.json> <guard.json> <result.json>",
    );
    process.exit(2);
  }
  const read = (p) => {
    try {
      return JSON.parse(readFileSync(p, "utf8"));
    } catch {
      return null;
    }
  };
  const result = checkPayment(read(paths[0]), read(paths[1]), read(paths[2]), {
    preflight: process.env.PREFLIGHT_SIGNER ?? "",
    guard: process.env.GUARD_SIGNER ?? "",
  });
  writeFileSync(paths[3], `${JSON.stringify(result, null, 2)}\n`);
  console.log(JSON.stringify(result, null, 2));
  process.exit(result.ok ? 0 : 1);
}
