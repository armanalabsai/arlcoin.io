import { strict as assert } from "node:assert";
import { describe, it } from "node:test";

import { findCalculations, plainNumber } from "../../src/content/calcExtract.ts";

describe("calcExtract: numbers as people write them", () => {
  it("reads decimal and thousands separators both ways", () => {
    assert.equal(plainNumber("40,80"), "40.80");
    assert.equal(plainNumber("40.80"), "40.80");
    assert.equal(plainNumber("1,234.56"), "1234.56");
    assert.equal(plainNumber("1.234,56"), "1234.56");
    assert.equal(plainNumber("1.234"), "1234");
    assert.equal(plainNumber("200 000"), "200000");
    assert.equal(plainNumber("-5"), "-5");
    assert.equal(plainNumber("abc"), undefined);
  });
});

describe("calcExtract: calculations in an assistant's answer", () => {
  it("finds arithmetic written with × ÷ and =", () => {
    const found = findCalculations("So the total is 3 × 1,250.50 + 99 = 3,850.50 per year.");
    assert.deepEqual(
      found.map((f) => [f.expr, f.equals]),
      [["3 * 1250.50 + 99", "3850.50"]],
    );
  });

  it("finds percentages in English and Turkish", () => {
    assert.deepEqual(
      findCalculations("12% of 340 is 40.80").map((f) => [f.expr, f.equals]),
      [["340 * 12 / 100", "40.80"]],
    );
    assert.deepEqual(
      findCalculations("340 TL'nin %12'si 40,80 TL eder.").map((f) => [f.expr, f.equals]),
      [["340 * 12 / 100", "40.80"]],
    );
  });

  it("keeps order, drops duplicates and finds nothing in plain prose", () => {
    const text = "First 2 + 2 = 4, then 10 / 4 = 2.5, and again 2 + 2 = 4.";
    assert.deepEqual(
      findCalculations(text).map((f) => f.expr),
      ["2 + 2", "10 / 4"],
    );
    assert.deepEqual(findCalculations("The meeting is at 10 and lasts an hour."), []);
  });
});
