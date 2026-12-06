import assert from "node:assert/strict";
import { Buffer } from "node:buffer";
import { readFileSync } from "node:fs";
import { describe, it } from "node:test";

import { extract } from "./extract.mjs";

const bytes = readFileSync(new URL("response.raw", import.meta.url));

describe("x402Pilot company enrichment, ticker UBER", () => {
  it("extracts company_name, cik and sic_code from the pinned response", () => {
    const r = extract(bytes);
    assert.equal(r.company_name, "Uber Technologies, Inc");
    assert.equal(r.cik, "0001543151");
    assert.equal(r.sic_code, "7389");
  });

  it("refuses a response that is not the pinned file", () => {
    const changed = Buffer.from(bytes.toString("utf8").replace("7389", "7390"), "utf8");
    assert.throws(() => extract(changed), /not the pinned file/);
  });
});
