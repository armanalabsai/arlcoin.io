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

import { CALC_SCRIPT, EARLIER_CALC_SCRIPTS, calcMatchSpec, calcOf } from "../src/calc.ts";
import {
  EARLIER_NUMBERS_SCRIPTS,
  EARLIER_SCRIPTS_UNTIL,
  NUMBERS_SCRIPT,
  ROUNDED_SCRIPTS_UNTIL,
  numbersMatchSpec,
  numbersOf,
} from "../src/numbers.ts";
import {
  EARLIER_SOURCE_SCRIPTS,
  SOURCE_SCRIPT,
  UNSIGNED_SCRIPT_UNTIL,
  sourceMatchSpec,
  sourceOf,
} from "../src/source.ts";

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

// Security report 2026-12-27: a run of digits and separators was joined into one number without
// looking at its groups, so "version 1.2.3" stated the figure 123, and the hyphen of a date was
// read as a minus sign.
describe("source-match script, what counts as a number", { skip: python === undefined }, () => {
  const inText = (text: string, equals: string) =>
    !/is not in the document/.test(
      run(SOURCE_SCRIPT, [text, JSON.stringify([{ label: "x", equals }])]).err,
    );

  it("does not join a version, an address or a list into one figure", () => {
    assert.equal(inText("version 1.2.3 released", "123"), false);
    assert.equal(inText("host 192.168.1.1 answered", "19216811"), false);
    assert.equal(inText("values 1,2,3 follow", "123"), false);
    assert.equal(inText("she is 5'6 tall", "56"), false);
    // The numbers written there are still found one by one.
    assert.equal(inText("version 1.2.3 released", "3"), true);
    assert.equal(inText("values 1,2,3 follow", "2"), true);
  });

  it("does not read the hyphen of a date or a range as a minus sign", () => {
    assert.equal(inText("signed on 2026-12-27", "-12"), false);
    assert.equal(inText("signed on 2026-12-27", "-27"), false);
    assert.equal(inText("signed on 2026-12-27", "12"), true);
    assert.equal(inText("signed on 2026-12-27", "2026"), true);
    assert.equal(inText("pages 10-20", "-20"), false);
    assert.equal(inText("a loss of -5 units", "-5"), true);
    assert.equal(inText("change: -1,250.50", "-1250.5"), true);
  });

  // Security report 2027-01-02: a negative value was also read without its sign, so a loss of
  // 1,250.50 in the document backed the claim of a gain of 1,250.50.
  it("does not read a negative value as the positive one", () => {
    for (const text of [
      "Net result: -1,250.50 USD",
      "Net result: \u22121,250.50 USD",
      "Net result: -$1,250.50",
      "Net result: -US$ 1,250.50",
      "Net result: -USD 1,250.50",
      "-1,250.50",
      "(-1,250.50)",
    ]) {
      assert.equal(inText(text, "1250.5"), false, text);
      assert.equal(inText(text, "-1250.5"), true, text);
    }
    // Both values are found when the document has both.
    assert.equal(inText("in 1,250.50, out -1,250.50", "1250.5"), true);
  });

  it("does not read a hyphen that joins a word and a number as a minus sign", () => {
    assert.equal(inText("invoice INV-1250", "1250"), true);
    assert.equal(inText("invoice INV-1250", "-1250"), false);
    assert.equal(inText("Q4-2026", "2026"), true);
  });

  it("reads thousands only in groups of three", () => {
    assert.equal(inText("total 1.234.567,89 EUR", "1234567.89"), true);
    assert.equal(inText("total 1,234,567.89 USD", "1234567.89"), true);
    assert.equal(inText("total 1'234'567.50 CHF", "1234567.5"), true);
    assert.equal(inText("total 1,234", "1234"), true);
    assert.equal(inText("total 12.34.567", "1234567"), false);
    assert.equal(inText("total 1.2.3,4", "123.4"), false);
    // Four digits before the only separator cannot be a group of thousands: it is the decimal.
    assert.equal(inText("weight 1234,567 kg", "1234567"), false);
    assert.equal(inText("weight 1234,567 kg", "1234.567"), true);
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

// Security report 2026-12-27: the scripts computed at 60 significant digits, so a sum or a
// calculation whose terms cancel past that length came out wrong and was still called exact.
const BIG = `1${"0".repeat(61)}`;
/** The run got past every check: all that failed is writing the result file outside a container. */
const held = (r: { err: string }) => !/ is |not a number|not allowed|must be/.test(r.err);

describe("numbers-match script, exact arithmetic", { skip: python === undefined }, () => {
  const withCsv = (csv: string, checks: unknown) => {
    const dir = mkdtempSync(join(tmpdir(), "arl-numbers-"));
    try {
      writeFileSync(join(dir, "data.csv"), csv);
      return run(NUMBERS_SCRIPT, [JSON.stringify(checks)], dir);
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
  };
  const check = (is: string, equals: string) => [{ column: "a", is, equals }];

  it("sums cells that cancel past 60 digits without losing the rest", () => {
    const csv = `a\n${BIG}\n1\n-${BIG}\n`;
    assert.match(withCsv(csv, check("sum", "0")).err, /a sum is 1, not 0/);
    assert.ok(held(withCsv(csv, check("sum", "1"))));
  });

  it("takes a mean exactly and rounds it half up at the stated decimals", () => {
    assert.ok(held(withCsv("a\n1\n1\n2\n", check("mean", "1.33"))));
    assert.match(withCsv("a\n1\n1\n2\n", check("mean", "1.34")).err, /not 1\.34/);
    assert.ok(held(withCsv("a\n1\n2\n", check("mean", "2"))));
    assert.ok(held(withCsv("a\n-1\n-2\n", check("mean", "-2"))));
    // (2 * 10^61 + 1) / 3 is a whole number of 61 digits: sixty sixes and a seven.
    const csv = `a\n${BIG}\n${BIG}\n1\n`;
    assert.match(withCsv(csv, check("mean", `${"6".repeat(60)}6`)).err, /, not 6/);
    assert.ok(held(withCsv(csv, check("mean", `${"6".repeat(60)}7.0`))));
  });

  it("refuses a cell that is not a plain number", () => {
    for (const cell of ["1e3", "1_000", "\u0661\u0662\u0663", "NaN", "Infinity", "0x10"]) {
      const r = withCsv(`a\n${cell}\n`, check("sum", "1000"));
      assert.match(r.err, /not a number/, cell);
    }
    for (const cell of ["5", "-5.25", "+5", ".5", "5."]) {
      assert.doesNotMatch(withCsv(`a\n${cell}\n`, check("count", "1")).err, /not a number/, cell);
    }
  });

  it("still gives count, min and max", () => {
    const csv = "a\n3\n-7.5\n\n12\n";
    assert.ok(held(withCsv(csv, check("count", "3"))));
    assert.ok(held(withCsv(csv, check("min", "-7.5"))));
    assert.ok(held(withCsv(csv, check("max", "12"))));
    assert.match(withCsv(csv, check("max", "13")).err, /a max is 12, not 13/);
  });
});

describe("calc-match script, exact arithmetic", { skip: python === undefined }, () => {
  const calc = (expr: string, equals: string) =>
    run(CALC_SCRIPT, [JSON.stringify([{ expr, equals }])]);

  it("keeps every digit when terms cancel past 60 digits", () => {
    assert.match(calc("10**61 + 1 - 10**61", "0").err, /is 1, not 0/);
    assert.ok(held(calc("10**61 + 1 - 10**61", "1")));
    assert.ok(held(calc(`(${BIG} + 0.5) * 2 - 2 * ${BIG}`, "1")));
  });

  it("divides exactly and rounds half up at the stated decimals", () => {
    assert.ok(held(calc("1/3", "0.3333")));
    assert.ok(held(calc("2/3", "0.67")));
    assert.ok(held(calc("5/2", "3")));
    assert.ok(held(calc("-5/2", "-3")));
    assert.ok(held(calc("1/3*3", "1.000000")));
    assert.match(calc("2/3", "0.66").err, /not 0\.66/);
  });

  it("gives the results it gave before for everyday calculations", () => {
    assert.ok(held(calc("340*12/100", "40.80")));
    assert.ok(held(calc("200000*(0.035/12)/(1-(1+0.035/12)**-360)", "898.09")));
    assert.ok(held(calc("2**-2", "0.25")));
    assert.ok(held(calc("-(3 - 5) * 1.5", "3.0")));
  });

  it("keeps its limits", () => {
    assert.match(calc("2**0.5", "1.41").err, /exponent must be a whole number/);
    assert.match(calc("2**1001", "1").err, /exponent must be a whole number/);
    assert.match(calc("1/0", "1").err, /division by zero/);
    assert.match(calc("0**-1", "1").err, /division by zero/);
  });
});

describe("claims made with the earlier scripts", () => {
  it("are the scripts requests carried before each change, byte for byte", () => {
    const sha = (t: string) => createHash("sha256").update(t).digest("hex");
    assert.deepEqual(
      EARLIER_NUMBERS_SCRIPTS.map((e) => [sha(e.script), e.until]),
      [
        ["40830fe899d645b5642ce36aee7b14a1d803ed8e420e4adcd5e21f1ca4ddbf10", EARLIER_SCRIPTS_UNTIL],
        ["df114484813b2159697ae8f202885d4ee7d367608660dbb1c39425f1324d6ab8", ROUNDED_SCRIPTS_UNTIL],
      ],
    );
    assert.deepEqual(
      EARLIER_CALC_SCRIPTS.map((e) => [sha(e.script), e.until]),
      [["7050bb08629be579daabfa45c43fddeb37c905e86e814b29ea84e40b9082a3be", ROUNDED_SCRIPTS_UNTIL]],
    );
    assert.deepEqual(
      EARLIER_SOURCE_SCRIPTS.map((e) => [sha(e.script), e.until]),
      [
        ["96611c59d1e8ed01b1c2f4ca3d42b2c00a49dccc9fce72795876cfa5f6a68da6", EARLIER_SCRIPTS_UNTIL],
        ["c3313ba3dc843f8c7233e6b3fca4083ea3ed7f4eeee9887651b9fd4635dd0b13", ROUNDED_SCRIPTS_UNTIL],
        ["a0de3629b4a41fdfbd0966fa0f7ebe076db457917af27e3c91596d41bc0022ed", UNSIGNED_SCRIPT_UNTIL],
      ],
    );
  });

  it("each is read as its claim only on a request opened before its own change", () => {
    const claim = {
      file: "https://x.y/d.csv",
      sha256: SHA,
      checks: [{ column: "a", is: "sum" as const, equals: "1" }],
    };
    for (const e of EARLIER_NUMBERS_SCRIPTS) {
      const spec = numbersMatchSpec(claim, e.script);
      assert.deepEqual(numbersOf(spec, e.until - 1), claim);
      for (const openedAt of [e.until, e.until + 86_400, undefined]) {
        assert.equal(numbersOf(spec, openedAt), undefined);
      }
    }
    const checks = [{ expr: "1+1", equals: "2" }];
    for (const e of EARLIER_CALC_SCRIPTS) {
      const spec = calcMatchSpec(checks, e.script);
      assert.deepEqual(calcOf(spec, e.until - 1), checks);
      for (const openedAt of [e.until, e.until + 86_400, undefined]) {
        assert.equal(calcOf(spec, openedAt), undefined);
      }
    }
    const figures = [{ label: "t", equals: "5" }];
    for (const e of EARLIER_SOURCE_SCRIPTS) {
      const spec = sourceMatchSpec("total 5", figures, e.script);
      assert.deepEqual(sourceOf(spec, e.until - 1), { source: "total 5", figures });
      for (const openedAt of [e.until, e.until + 86_400, undefined]) {
        assert.equal(sourceOf(spec, openedAt), undefined);
      }
    }
    // Today's scripts are read at any age.
    assert.deepEqual(calcOf(calcMatchSpec(checks)), checks);
    assert.deepEqual(calcOf(calcMatchSpec(checks), 1), checks);
  });

  it("are read back as the claims they made, for a request opened before the change", () => {
    const claim = {
      file: "https://x.y/d.csv",
      sha256: SHA,
      checks: [{ column: "a", is: "sum" as const, equals: "1" }],
    };
    const before = EARLIER_SCRIPTS_UNTIL - 1;
    for (const { script } of EARLIER_NUMBERS_SCRIPTS) {
      assert.deepEqual(numbersOf(numbersMatchSpec(claim, script), before), claim);
    }
    const figures = [{ label: "t", equals: "5" }];
    for (const { script } of EARLIER_SOURCE_SCRIPTS) {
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
    for (const openedAt of [ROUNDED_SCRIPTS_UNTIL, ROUNDED_SCRIPTS_UNTIL + 86_400, undefined]) {
      for (const { script } of EARLIER_NUMBERS_SCRIPTS) {
        assert.equal(numbersOf(numbersMatchSpec(claim, script), openedAt), undefined);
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
