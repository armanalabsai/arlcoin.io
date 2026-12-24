// tools/call checks the arguments against the tool's own inputSchema before the tool runs.

import { strict as assert } from "node:assert";
import { describe, it } from "node:test";

import { handle, type Tool } from "../src/index.ts";
import { inputProblem } from "../src/inputSchema.ts";

function probe() {
  let runs = 0;
  const tool: Tool = {
    name: "probe",
    description: "a tool that counts its runs",
    inputSchema: {
      type: "object",
      properties: {
        id: { type: "string", pattern: "^0x[0-9a-f]{4}$" },
        count: { type: "integer", minimum: 1, maximum: 5 },
        mode: { type: "string", enum: ["a", "b"] },
        tags: { type: "array", items: { type: "string" }, minItems: 1, maxItems: 2 },
        nested: {
          type: "object",
          properties: { ok: { type: "boolean" } },
          required: ["ok"],
          additionalProperties: false,
        },
        anything: { description: "no type: any JSON value" },
      },
      required: ["id"],
      additionalProperties: false,
    },
    run: () => {
      runs++;
      return Promise.resolve({ ok: true });
    },
  };
  const call = async (args: unknown) => {
    const res = (await handle(
      { jsonrpc: "2.0", id: 1, method: "tools/call", params: { name: "probe", arguments: args } },
      [tool],
    )) as { result?: { isError: boolean; content: { text: string }[] } };
    return { isError: res.result?.isError, text: res.result?.content[0]?.text ?? "" };
  };
  return { call, runs: () => runs };
}

describe("tools/call input check", () => {
  it("runs the tool when the arguments match its schema", async () => {
    const p = probe();
    const res = await p.call({
      id: "0xabcd",
      count: 2,
      mode: "a",
      tags: ["x"],
      nested: { ok: true },
      anything: { free: [1, "two"] },
    });
    assert.equal(res.isError, false);
    assert.equal(p.runs(), 1);
  });

  const refused: [string, unknown, RegExp][] = [
    ["a missing required argument", {}, /id is required/],
    [
      "an argument the schema does not name",
      { id: "0xabcd", extra: 1 },
      /extra is not an argument/,
    ],
    ["a wrong type", { id: 7 }, /id must be a string/],
    ["a string outside the pattern", { id: "abcd" }, /id does not match/],
    [
      "a fraction where an integer is asked",
      { id: "0xabcd", count: 1.5 },
      /count must be an integer/,
    ],
    ["a number below the minimum", { id: "0xabcd", count: 0 }, /count must be at least 1/],
    ["a number above the maximum", { id: "0xabcd", count: 6 }, /count must be at most 5/],
    ["a value outside the enum", { id: "0xabcd", mode: "c" }, /mode must be one of/],
    ["an array that is too long", { id: "0xabcd", tags: ["a", "b", "c"] }, /tags takes at most 2/],
    ["an empty array where one item is asked", { id: "0xabcd", tags: [] }, /tags takes at least 1/],
    ["a wrong item type", { id: "0xabcd", tags: [1] }, /tags\[0\] must be a string/],
    ["a nested object missing its field", { id: "0xabcd", nested: {} }, /nested\.ok is required/],
    ["null where a string is asked", { id: null }, /id must be a string/],
  ];
  for (const [name, args, message] of refused) {
    it(`refuses ${name} and does not run the tool`, async () => {
      const p = probe();
      const res = await p.call(args);
      assert.equal(res.isError, true);
      assert.match(res.text, message);
      assert.equal(p.runs(), 0);
    });
  }

  it("reads NaN and Infinity as not a number", () => {
    assert.match(inputProblem({ type: "number" }, Number.NaN, "x") ?? "", /x must be a number/);
    assert.match(inputProblem({ type: "integer" }, Infinity, "x") ?? "", /x must be an integer/);
  });
});
