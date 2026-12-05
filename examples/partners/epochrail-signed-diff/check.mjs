// Checks an EpochRail signed point-in-time response that was pinned as a job input.
//
//   node check.mjs evidence.json result.json
//
// Pure Node.js, no dependencies and no network: the signature is verified against the EpochRail
// key pinned below, so a provider cannot swap the key inside the evidence file. Exit code 0 only
// when the signature verifies and every claimed field is reproduced from the signed bytes.

import { Buffer } from "node:buffer";
import { createHash, createPublicKey, verify } from "node:crypto";
import { readFileSync, writeFileSync } from "node:fs";
import { pathToFileURL } from "node:url";

export const EVIDENCE_VERSION = "pit-signed-response-evidence/1";

/** EpochRail's published signing keys (https://epochrail.com/.well-known/pit-public-key.json). */
export const EPOCHRAIL_KEYS = {
  "pit-ed25519-2026-01": "HGtY/ffIBZzTcclXkAP5mvwVPzZ/u21sPP2IfZK69Lc=",
};

const ISO_UTC = /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}(\.\d+)?Z$/;

function fail(reason) {
  return { ok: false, reason };
}

/** A base64 string decoded strictly: it must encode back to itself. */
function strictBase64(value) {
  if (typeof value !== "string" || value === "") return undefined;
  const bytes = Buffer.from(value, "base64");
  return bytes.toString("base64") === value ? bytes : undefined;
}

/**
 * Verifies one evidence document against the trusted keys.
 * Signed bytes: UTF-8 of timestamp + "\n" + pathname + "\n" + the raw response body.
 */
export function checkEvidence(evidence, trustedKeys = EPOCHRAIL_KEYS) {
  if (evidence === null || typeof evidence !== "object") return fail("evidence is not an object");
  if (evidence.version !== EVIDENCE_VERSION) return fail("unknown evidence version");

  const { key_id: keyId, pathname, timestamp } = evidence;
  if (typeof keyId !== "string" || !Object.hasOwn(trustedKeys, keyId)) {
    return fail("key_id is not a trusted EpochRail key");
  }
  if (typeof pathname !== "string" || !pathname.startsWith("/") || /[?#]/.test(pathname)) {
    return fail("pathname must be a path without a query string");
  }
  if (pathname.length > 1 && pathname.endsWith("/")) return fail("pathname has a trailing slash");
  if (typeof timestamp !== "string" || !ISO_UTC.test(timestamp)) {
    return fail("timestamp is not ISO 8601 UTC");
  }

  const body = strictBase64(evidence.body_base64);
  if (body === undefined) return fail("body_base64 is not valid base64");
  const signature = strictBase64(evidence.signature_base64);
  if (signature === undefined || signature.length !== 64) {
    return fail("signature_base64 is not a 64-byte signature");
  }
  const rawKey = strictBase64(trustedKeys[keyId]);
  if (rawKey === undefined || rawKey.length !== 32) return fail("trusted key is not 32 bytes");

  const key = createPublicKey({
    key: { kty: "OKP", crv: "Ed25519", x: rawKey.toString("base64url") },
    format: "jwk",
  });
  const signed = Buffer.concat([Buffer.from(`${timestamp}\n${pathname}\n`, "utf8"), body]);
  if (!verify(null, signed, key, signature)) return fail("signature does not verify");

  const bodySha256 = `0x${createHash("sha256").update(body).digest("hex")}`;
  let parsed;
  try {
    parsed = JSON.parse(body.toString("utf8"));
  } catch {
    return fail("signed body is not JSON");
  }
  const events = Array.isArray(parsed?.events) ? parsed.events.length : null;

  const claimed = evidence.claimed ?? {};
  if (claimed.body_sha256 !== undefined && claimed.body_sha256 !== bodySha256) {
    return fail("claimed body_sha256 is not reproduced");
  }
  if (claimed.events !== undefined && claimed.events !== events) {
    return fail("claimed events count is not reproduced");
  }

  return {
    ok: true,
    key_id: keyId,
    pathname,
    timestamp,
    body_sha256: bodySha256,
    body_bytes: body.length,
    events,
  };
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  const [evidencePath, resultPath] = process.argv.slice(2);
  if (!evidencePath || !resultPath) {
    console.error("usage: node check.mjs evidence.json result.json");
    process.exit(2);
  }
  let result;
  try {
    result = checkEvidence(JSON.parse(readFileSync(evidencePath, "utf8")));
  } catch (e) {
    result = fail(e instanceof Error ? e.message : String(e));
  }
  writeFileSync(resultPath, `${JSON.stringify(result, null, 2)}\n`);
  process.exit(result.ok ? 0 : 1);
}
