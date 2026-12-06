// Reads one x402 Data API (x402Pilot) company-enrichment response, saved byte for byte, checks it
// is the pinned file and extracts three deterministic fields. Pure Node.js, no network.
import { createHash } from "node:crypto";
import { readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";

/** SHA-256 of response.raw, pinned when the response was saved (2026-12-07). */
export const PINNED_SHA256 = "9b616a0982e917383525c3ecd44d13f8e8e6c8fa01eb5f4e0d8963adbf3eeddb";

/** The fields validators reproduce from the pinned response. */
export function extract(bytes) {
  const sha256 = createHash("sha256").update(bytes).digest("hex");
  if (sha256 !== PINNED_SHA256) throw new Error(`response is not the pinned file (${sha256})`);
  const first = JSON.parse(bytes.toString("utf8")).results?.[0];
  if (!first) throw new Error("response has no results[0]");
  return {
    sha256,
    company_name: first.company_name,
    cik: first.cik,
    sic_code: first.sic_code,
  };
}

if (process.argv[1] === fileURLToPath(import.meta.url)) {
  const file = process.argv[2] ?? new URL("response.raw", import.meta.url);
  console.log(JSON.stringify(extract(readFileSync(file)), null, 2));
}
