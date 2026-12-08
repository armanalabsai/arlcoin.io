import { strict as assert } from "node:assert";
import { describe, it } from "node:test";

import {
  expectedFromComments,
  findCode,
  findFigures,
  guessLanguage,
} from "../../src/content/codeExtract.ts";

describe("codeExtract: figures an answer quotes", () => {
  it("reads each figure once with the words before it", () => {
    const found = findFigures("Genel toplam 1.481,47 TL, KDV 246,91 TL; again 1.481,47.");
    assert.deepEqual(found, [
      { label: "Genel toplam", equals: "1481.47" },
      { label: "KDV", equals: "246.91" },
    ]);
    assert.deepEqual(findFigures("no figures here"), []);
  });
});

describe("codeExtract: code an answer contains", () => {
  it("takes the first program and the output block after it", () => {
    const answer =
      "Here you go:\n```python\nprint(sum(range(10)))\n```\nIt prints:\n```\n45\n```\n";
    assert.deepEqual(findCode(answer), {
      language: "python",
      code: "print(sum(range(10)))",
      output: "45",
    });
  });

  it("tells JavaScript from Python and finds nothing without a fence", () => {
    assert.equal(findCode("```js\nconsole.log(1)\n```")?.language, "node");
    assert.equal(guessLanguage("const x = 1;\nconsole.log(x)"), "node");
    assert.equal(guessLanguage("x = 1\nprint(x)"), "python");
    assert.equal(findCode("just text"), undefined);
  });

  it("reads the stated output from the comments next to each print", () => {
    const answer =
      "```python\ndef avg(xs):\n    return sum(xs) / len(xs)\n\nprint(avg([70, 80, 90]))   # 80.0 ✅\nprint(avg([60, 60]))   # 80.0 ❌ beklenen: 60.0\n```";
    assert.equal(findCode(answer)?.output, "80.0\n60.0");
    assert.equal(
      expectedFromComments("console.log(2) // → 2\nconsole.log('a') // a", "node"),
      "2\na",
    );
    // A print without a comment, or inside a loop, leaves the order unknown: nothing is guessed.
    assert.equal(expectedFromComments("print(1)  # 1\nprint(2)", "python"), "");
    assert.equal(expectedFromComments("for i in range(2):\n    print(i)  # 0", "python"), "");
  });
});
