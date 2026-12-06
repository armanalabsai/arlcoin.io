// A signed stamp on a piece of work, checked offline.
//
//   STAMP_PUBKEY=<base64 Ed25519 key> node check.mjs <stamp.json> <work.txt> <result.json>
//
// An outside checker re-checks a piece of work and signs a stamp: pass, fail or inconclusive. This
// check confirms, with no network and no dependencies, that the pinned key signed exactly this
// stamp and that the stamp is about exactly this work. It exits 0 only when every check holds and
// the stamp's verdict is "pass".

import { Buffer } from "node:buffer";
import { createHash, createPublicKey, verify } from "node:crypto";
import { readFileSync, writeFileSync } from "node:fs";
import { pathToFileURL } from "node:url";

const sha256 = (data) => createHash("sha256").update(data).digest("hex");

/** JSON with sorted keys and no whitespace; strings as JSON.stringify writes them. */
export function canonical(value) {
  if (Array.isArray(value)) return `[${value.map(canonical).join(",")}]`;
  if (value !== null && typeof value === "object") {
    return `{${Object.keys(value)
      .sort()
      .map((k) => `${JSON.stringify(k)}:${canonical(value[k])}`)
      .join(",")}}`;
  }
  if (typeof value === "number" && !Number.isSafeInteger(value))
    throw new Error("only whole numbers have one canonical form");
  return JSON.stringify(value);
}

/** The hash a stamp is signed under: its canonical JSON without `entry_hash` and `signature`. */
export function entryHash(stamp) {
  const signed = { ...stamp };
  delete signed.entry_hash;
  delete signed.signature;
  return sha256(Buffer.from(canonical(signed), "utf8"));
}

/** An Ed25519 public key from its 32 raw bytes in base64, or null. */
export function ed25519Key(base64) {
  const raw = Buffer.from(base64, "base64");
  if (raw.length !== 32) return null;
  return createPublicKey({
    key: Buffer.concat([Buffer.from("302a300506032b6570032100", "hex"), raw]),
    format: "der",
    type: "spki",
  });
}

/** Checks one stamp against the pinned key and the work it is said to cover. */
export function checkStamp(stamp, work, pinnedKey) {
  const shaped =
    stamp !== null &&
    typeof stamp === "object" &&
    !Array.isArray(stamp) &&
    typeof stamp.entry_hash === "string" &&
    typeof stamp.signature === "string" &&
    typeof stamp.output_sha256 === "string" &&
    typeof stamp.verdict === "string";
  const checks = {
    stamp_well_formed: shaped,
    entry_hash_matches: false,
    signature_valid: false,
    stamp_is_about_this_work: false,
    verdict_is_pass: false,
  };
  if (shaped) {
    try {
      checks.entry_hash_matches = entryHash(stamp) === stamp.entry_hash;
      const key = ed25519Key(pinnedKey);
      const signature = Buffer.from(stamp.signature, "base64");
      checks.signature_valid =
        checks.entry_hash_matches &&
        key !== null &&
        signature.length === 64 &&
        verify(null, Buffer.from(stamp.entry_hash, "utf8"), key, signature);
    } catch {
      checks.signature_valid = false;
    }
    checks.stamp_is_about_this_work = stamp.output_sha256 === sha256(work);
    checks.verdict_is_pass = stamp.verdict === "pass";
  }
  return {
    version: "signed-stamp-check/1",
    ok: Object.values(checks).every(Boolean),
    checks,
    verdict: shaped && checks.signature_valid ? stamp.verdict : null,
    stamp_id: shaped && typeof stamp.id === "string" ? stamp.id : null,
    work_sha256: sha256(work),
  };
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  const [stampPath, workPath, resultPath] = process.argv.slice(2);
  if (!stampPath || !workPath || !resultPath) {
    console.error(
      "usage: STAMP_PUBKEY=<base64> node check.mjs <stamp.json> <work.txt> <result.json>",
    );
    process.exit(2);
  }
  const read = () => {
    try {
      return JSON.parse(readFileSync(stampPath, "utf8"));
    } catch {
      return null;
    }
  };
  const result = checkStamp(read(), readFileSync(workPath), process.env.STAMP_PUBKEY ?? "");
  writeFileSync(resultPath, `${JSON.stringify(result, null, 2)}\n`);
  console.log(JSON.stringify(result, null, 2));
  process.exit(result.ok ? 0 : 1);
}
