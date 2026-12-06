import assert from "node:assert/strict";
import { test } from "node:test";

import { limitSeconds } from "../index.mjs";

test("reads a duration through the installed dependency", () => {
  assert.equal(limitSeconds("5m"), 300);
  assert.throws(() => limitSeconds("soon"));
});
