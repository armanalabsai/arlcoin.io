import { strict as assert } from "node:assert";
import { describe, it } from "node:test";

import { cellText } from "../../src/content/fileText.ts";

describe("fileText: spreadsheet cells as text", () => {
  it("writes numbers plainly, dates as days and empty cells as nothing", () => {
    assert.equal(cellText(1481.47), "1481.47");
    assert.equal(cellText(new Date(Date.UTC(2026, 11, 8))), "2026-12-08");
    assert.equal(cellText(null), "");
    assert.equal(cellText(true), "true");
    assert.equal(cellText("KDV"), "KDV");
  });
});
