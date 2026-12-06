// A signed review verdict, checked offline.
//
//   VERDICT_PUBKEY=<64 hex> node check.mjs <verdict.json> <terms.txt> <result.json>
//
// A reviewer signs its verdict on a job's terms as a Nostr event (NIP-01 id, BIP-340 signature).
// This check confirms, with no network and no dependencies, that the pinned key signed exactly
// this verdict, that the verdict is about exactly this text, and that the verdict lets the job go
// ahead (approve or approve_with_concerns). It exits 0 only when every check holds, so a reject,
// signed and valid, still makes the job's run fail.

import { Buffer } from "node:buffer";
import { createHash } from "node:crypto";
import { readFileSync, writeFileSync } from "node:fs";
import { pathToFileURL } from "node:url";

const P = 0xfffffffffffffffffffffffffffffffffffffffffffffffffffffffefffffc2fn;
const N = 0xfffffffffffffffffffffffffffffffebaaedce6af48a03bbfd25e8cd0364141n;
const G = [
  0x79be667ef9dcbbac55a06295ce870b07029bfcdb2dce28d959f2815b16f81798n,
  0x483ada7726a3c4655da4fbfc0e1108a8fd17b448a68554199c47d08ffb10d4b8n,
];

const mod = (a, m = P) => ((a % m) + m) % m;

function pow(base, exp, m = P) {
  let r = 1n;
  let b = mod(base, m);
  for (let e = exp; e > 0n; e >>= 1n) {
    if (e & 1n) r = (r * b) % m;
    b = (b * b) % m;
  }
  return r;
}

const inv = (a) => pow(a, P - 2n);

/** Affine addition on secp256k1; null is the point at infinity. */
export function add(a, b) {
  if (a === null) return b;
  if (b === null) return a;
  const [x1, y1] = a;
  const [x2, y2] = b;
  if (x1 === x2 && mod(y1 + y2) === 0n) return null;
  const l = x1 === x2 ? mod(3n * x1 * x1 * inv(2n * y1)) : mod((y2 - y1) * inv(mod(x2 - x1)));
  const x3 = mod(l * l - x1 - x2);
  return [x3, mod(l * (x1 - x3) - y1)];
}

export function mul(point, k) {
  let r = null;
  let p = point;
  for (let e = mod(k, N); e > 0n; e >>= 1n) {
    if (e & 1n) r = add(r, p);
    p = add(p, p);
  }
  return r;
}

/** The point with this x coordinate and an even y, or null (BIP-340 lift_x). */
export function liftX(x) {
  if (x >= P) return null;
  const c = mod(x * x * x + 7n);
  const y = pow(c, (P + 1n) / 4n);
  if (mod(y * y) !== c) return null;
  return [x, y & 1n ? P - y : y];
}

const HEX64 = /^[0-9a-f]{64}$/;
const HEX128 = /^[0-9a-f]{128}$/;
const sha256 = (...parts) => {
  const h = createHash("sha256");
  for (const p of parts) h.update(p);
  return h.digest();
};

export function taggedHash(tag, ...parts) {
  const t = sha256(Buffer.from(tag, "utf8"));
  return sha256(t, t, ...parts);
}

/** BIP-340 verification of a 32-byte message; all three arguments are lowercase hex. */
export function verifySchnorr(sigHex, msgHex, pubkeyHex) {
  if (!HEX128.test(sigHex) || !HEX64.test(msgHex) || !HEX64.test(pubkeyHex)) return false;
  const point = liftX(BigInt(`0x${pubkeyHex}`));
  const r = BigInt(`0x${sigHex.slice(0, 64)}`);
  const s = BigInt(`0x${sigHex.slice(64)}`);
  if (point === null || r >= P || s >= N) return false;
  const e = mod(
    BigInt(
      `0x${taggedHash(
        "BIP0340/challenge",
        Buffer.from(sigHex.slice(0, 64), "hex"),
        Buffer.from(pubkeyHex, "hex"),
        Buffer.from(msgHex, "hex"),
      ).toString("hex")}`,
    ),
    N,
  );
  const R = add(mul(G, s), mul(point, N - e));
  return R !== null && (R[1] & 1n) === 0n && R[0] === r;
}

/** The verdict values under which the job goes ahead. */
export const APPROVING = ["approve", "approve_with_concerns"];

// NIP-01, "Events and signatures": no whitespace or line breaks, and in strings exactly these
// seven characters are escaped. Every other character, other control characters and non-ASCII
// included, is written as itself in UTF-8.
const NIP01_ESCAPES = new Map([
  ["\n", "\\n"],
  ['"', '\\"'],
  ["\\", "\\\\"],
  ["\r", "\\r"],
  ["\t", "\\t"],
  ["\b", "\\b"],
  ["\f", "\\f"],
]);

/** One value of the NIP-01 serialization: a string, an integer or an array of them. */
export function nip01(value) {
  if (typeof value === "string") {
    return `"${value.replace(/[\n"\\\r\t\b\f]/g, (c) => NIP01_ESCAPES.get(c))}"`;
  }
  if (Number.isSafeInteger(value)) return String(value);
  if (Array.isArray(value)) return `[${value.map(nip01).join(",")}]`;
  throw new TypeError("NIP-01 serializes strings, integers and arrays only");
}

/** The NIP-01 id of an event: SHA-256 of the UTF-8 bytes of its serialization. */
export function eventId(e) {
  return sha256(
    Buffer.from(nip01([0, e.pubkey, e.created_at, e.kind, e.tags, e.content]), "utf8"),
  ).toString("hex");
}

/** A string that UTF-8 can carry unchanged: no unpaired surrogate. */
const isText = (s) =>
  typeof s === "string" &&
  !/[\uD800-\uDBFF](?![\uDC00-\uDFFF])|(?<![\uD800-\uDBFF])[\uDC00-\uDFFF]/.test(s);

/**
 * Checks one signed verdict against the pinned key and the job's terms.
 * `document` is the reviewer's response (with `signed_event`) or the bare event.
 */
export function checkVerdict(document, terms, pinnedKey) {
  const e = document?.signed_event ?? document;
  const shaped =
    e !== null &&
    typeof e === "object" &&
    typeof e.pubkey === "string" &&
    typeof e.id === "string" &&
    typeof e.sig === "string" &&
    isText(e.content) &&
    Number.isSafeInteger(e.created_at) &&
    e.created_at >= 0 &&
    Number.isSafeInteger(e.kind) &&
    e.kind >= 0 &&
    Array.isArray(e.tags) &&
    e.tags.every((t) => Array.isArray(t) && t.every(isText));
  const checks = {
    event_well_formed: shaped,
    key_is_pinned: false,
    event_id_matches: false,
    signature_valid: false,
    verdict_is_about_these_terms: false,
    verdict_lets_the_job_go_ahead: false,
  };
  let content = null;
  if (shaped) {
    checks.key_is_pinned = HEX64.test(pinnedKey) && e.pubkey === pinnedKey;
    checks.event_id_matches = eventId(e) === e.id;
    checks.signature_valid = checks.event_id_matches && verifySchnorr(e.sig, e.id, e.pubkey);
    try {
      content = JSON.parse(e.content);
    } catch {
      content = null;
    }
    checks.verdict_is_about_these_terms =
      content !== null &&
      typeof content === "object" &&
      content.artifact_hash === sha256(terms).toString("hex");
  }
  // The verdict's value is read only from a verdict that passed the first five checks.
  const authentic =
    checks.event_well_formed &&
    checks.key_is_pinned &&
    checks.event_id_matches &&
    checks.signature_valid &&
    checks.verdict_is_about_these_terms;
  const verdict = authentic && typeof content.verdict === "string" ? content.verdict : null;
  checks.verdict_lets_the_job_go_ahead = verdict !== null && APPROVING.includes(verdict);
  const ok = Object.values(checks).every(Boolean);
  return {
    version: "signed-verdict-check/2",
    ok,
    checks,
    verdict,
    event_id: shaped ? e.id : null,
    terms_sha256: sha256(terms).toString("hex"),
  };
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  const [verdictPath, termsPath, resultPath] = process.argv.slice(2);
  const key = process.env.VERDICT_PUBKEY ?? "";
  if (!verdictPath || !termsPath || !resultPath) {
    console.error(
      "usage: VERDICT_PUBKEY=<hex> node check.mjs <verdict.json> <terms.txt> <result.json>",
    );
    process.exit(2);
  }
  const read = () => {
    try {
      return JSON.parse(readFileSync(verdictPath, "utf8"));
    } catch {
      return null;
    }
  };
  const result = checkVerdict(read(), readFileSync(termsPath), key);
  writeFileSync(resultPath, `${JSON.stringify(result, null, 2)}\n`);
  console.log(JSON.stringify(result, null, 2));
  process.exit(result.ok ? 0 : 1);
}
