import { strict as assert } from "node:assert";
import { describe, it } from "node:test";

import { HIDDEN, hidePrivate } from "../../src/content/privacy.ts";

describe("privacy: private details hidden before the proof page", () => {
  it("hides e-mails, phones, account, card and long ID numbers", () => {
    const doc = [
      "Contact: jane.doe@example.com, +44 207 946 09 58 or 0532 123 45 67",
      "Account DE89 3704 0044 0532 0130 00",
      "Card 4111 1111 1111 1111",
      "Customer no 12345678901",
    ].join("\n");
    const { text, hidden } = hidePrivate(doc);
    assert.equal(hidden, 6);
    for (const secret of ["jane.doe", "946 09 58", "123 45 67", "DE89", "4111", "12345678901"]) {
      assert.ok(!text.includes(secret), secret);
    }
    assert.ok(text.includes(HIDDEN));
  });

  it("keeps the amounts, rates and dates a check reads", () => {
    const doc = "Total 1,481.47 EUR, VAT 20% = 246.91, due 2026-12-08, big 1234567890.55";
    assert.deepEqual(hidePrivate(doc), { text: doc, hidden: 0 });
  });
});
