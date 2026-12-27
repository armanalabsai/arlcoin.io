// The Python check scripts, run as the container runs them (standard library only). Skipped where
// no Python is installed. Security reports 2026-12-27: a long figure was compared after rounding,
// and a CSV with a repeated column name or an over-long row was read without complaint.
import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { createHash } from "node:crypto";
import { mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { describe, it } from "node:test";

import {
  EARLIER_NUMBERS_SCRIPTS,
  EARLIER_SCRIPTS_UNTIL,
  NUMBERS_SCRIPT,
  numbersMatchSpec,
  numbersOf,
} from "../src/numbers.ts";
import { EARLIER_SOURCE_SCRIPTS, SOURCE_SCRIPT, sourceMatchSpec, sourceOf } from "../src/source.ts";

const python = ["python3", "python"].find(
  (bin) =>
    spawnSync(bin, ["-c", "import sys; sys.exit(0 if sys.version_info[0] == 3 else 1)"]).status ===
    0,
);
const run = (script: string, args: string[], cwd?: string) => {
  const r = spawnSync(python ?? "python3", ["-c", script, ...args], { cwd, encoding: "utf8" });
  return { status: r.status, err: r.stderr };
};
const SHA = "a".repeat(64);

describe("source-match script", { skip: python === undefined }, () => {
  it("does not take a 30-digit figure for one that differs in the last digit", () => {
    const r = run(SOURCE_SCRIPT, [
      "total 123456789012345678901234567890 units",
      JSON.stringify([{ label: "total", equals: "123456789012345678901234567891" }]),
    ]);
    assert.notEqual(r.status, 0);
    assert.match(r.err, /123456789012345678901234567891 is not in the document/);
  });

  it("still finds a figure written another way", () => {
    const r = run(SOURCE_SCRIPT, [
      "price 40,80 today",
      JSON.stringify([{ label: "price", equals: "41.8" }]),
    ]);
    assert.match(r.err, /41\.8 is not in the document/);
    const ok = run(SOURCE_SCRIPT, [
      "price 40,80 today",
      JSON.stringify([{ label: "price", equals: "40.8" }]),
    ]);
    assert.doesNotMatch(ok.err, /is not in the document/);
  });
});

describe("numbers-match script", { skip: python === undefined }, () => {
  const withCsv = (csv: string, checks: unknown) => {
    const dir = mkdtempSync(join(tmpdir(), "arl-numbers-"));
    try {
      writeFileSync(join(dir, "data.csv"), csv);
      return run(NUMBERS_SCRIPT, [JSON.stringify(checks)], dir);
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
  };
  const sum30 = [{ column: "amount", is: "sum", equals: "30" }];

  it("refuses a file that names a column twice", () => {
    const r = withCsv("amount,amount\n1000,10\n2000,20\n", sum30);
    assert.notEqual(r.status, 0);
    assert.match(r.err, /column amount is named more than once/);
  });

  it("refuses a row with more fields than the header", () => {
    const r = withCsv("amount\n10,9999\n20\n", sum30);
    assert.notEqual(r.status, 0);
    assert.match(r.err, /row 2 has 2 fields, the header has 1/);
  });

  it("refuses a row with fewer fields than the header", () => {
    const r = withCsv("id,amount\n1,10\n2\n", sum30);
    assert.notEqual(r.status, 0);
    assert.match(r.err, /row 3 has 1 fields, the header has 2/);
  });
});

describe("claims made with the earlier scripts", () => {
  it("are the scripts requests carried before 2026-12-27, byte for byte", () => {
    const sha = (t: string) => createHash("sha256").update(t).digest("hex");
    assert.deepEqual(EARLIER_NUMBERS_SCRIPTS.map(sha), [
      "40830fe899d645b5642ce36aee7b14a1d803ed8e420e4adcd5e21f1ca4ddbf10",
    ]);
    assert.deepEqual(EARLIER_SOURCE_SCRIPTS.map(sha), [
      "96611c59d1e8ed01b1c2f4ca3d42b2c00a49dccc9fce72795876cfa5f6a68da6",
    ]);
  });

  it("are read back as the claims they made, for a request opened before the change", () => {
    const claim = {
      file: "https://x.y/d.csv",
      sha256: SHA,
      checks: [{ column: "a", is: "sum" as const, equals: "1" }],
    };
    const before = EARLIER_SCRIPTS_UNTIL - 1;
    for (const script of EARLIER_NUMBERS_SCRIPTS) {
      assert.deepEqual(numbersOf(numbersMatchSpec(claim, script), before), claim);
    }
    const figures = [{ label: "t", equals: "5" }];
    for (const script of EARLIER_SOURCE_SCRIPTS) {
      assert.deepEqual(sourceOf(sourceMatchSpec("total 5", figures, script), before), {
        source: "total 5",
        figures,
      });
    }
  });

  // Security report 2026-12-27: the earlier scripts are public, so a new request could carry one
  // and still be shown as the claim, with the looser check the change removed.
  it("are not read as a claim on a request opened after the change, or of unknown age", () => {
    const claim = {
      file: "https://x.y/d.csv",
      sha256: SHA,
      checks: [{ column: "a", is: "sum" as const, equals: "1" }],
    };
    const figures = [{ label: "t", equals: "5" }];
    for (const openedAt of [EARLIER_SCRIPTS_UNTIL, EARLIER_SCRIPTS_UNTIL + 86_400, undefined]) {
      for (const script of EARLIER_NUMBERS_SCRIPTS) {
        assert.equal(numbersOf(numbersMatchSpec(claim, script), openedAt), undefined);
      }
      for (const script of EARLIER_SOURCE_SCRIPTS) {
        assert.equal(sourceOf(sourceMatchSpec("total 5", figures, script), openedAt), undefined);
      }
      // The scripts of today are read at any age.
      assert.deepEqual(numbersOf(numbersMatchSpec(claim), openedAt), claim);
      assert.ok(sourceOf(sourceMatchSpec("total 5", figures), openedAt));
    }
  });

  it("a script this code never shipped is not read as a claim", () => {
    const spec = sourceMatchSpec("total 5", [{ label: "t", equals: "5" }], "print(1)");
    assert.equal(sourceOf(spec), undefined);
  });
});
