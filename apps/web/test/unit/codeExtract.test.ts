import { strict as assert } from "node:assert";
import { describe, it } from "node:test";

import { findCode, findFigures, guessLanguage } from "../../src/content/codeExtract.ts";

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
});
