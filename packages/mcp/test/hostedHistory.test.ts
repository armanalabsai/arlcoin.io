import assert from "node:assert/strict";
import { describe, it } from "node:test";

import { ToolInputError, isLogRangeRefusal, withHostedHistory, type Tool } from "../src/index.ts";

const refusal = new Error(
  'RPC Request failed. URL: https://base.drpc.org Request body: {"method":"eth_getLogs"} Details: ranges over 100 blocks are not supported on free plan',
);

/** One tool named like a history tool, wrapped; `run` is what the local read does. */
function wrapped(run: Tool["run"], answer: unknown, asked: string[] = []): Tool {
  const fetch = (url: string, init: { body: string }) => {
    const body = JSON.parse(init.body) as { params: { name: string } };
    asked.push(`${url} ${body.params.name}`);
    return Promise.resolve({
      ok: true,
      status: 200,
      json: () => Promise.resolve({ jsonrpc: "2.0", id: 1, result: answer }),
    });
  };
  const tools = withHostedHistory(
    [{ name: "arl_list_validators", description: "", inputSchema: {}, run }],
    { fetch },
  );
  const tool = tools[0];
  assert.ok(tool);
  return tool;
}

const ok = (text: string) => ({ content: [{ type: "text", text }], isError: false });

describe("hosted history fallback", () => {
  it("answers a refused log read from the hosted server and says so", async () => {
    const asked: string[] = [];
    const tool = wrapped(
      () => Promise.reject(refusal),
      ok('{"chainId":8453,"validators":[]}'),
      asked,
    );
    assert.deepEqual(await tool.run({}), {
      chainId: 8453,
      validators: [],
      readVia: "https://arlcoin.io/mcp",
    });
    assert.deepEqual(asked, ["https://arlcoin.io/mcp arl_list_validators"]);
  });

  it("never calls out when the local read works", async () => {
    const asked: string[] = [];
    const tool = wrapped(() => Promise.resolve({ local: true }), ok("{}"), asked);
    assert.deepEqual(await tool.run({}), { local: true });
    assert.equal(asked.length, 0);
  });

  it("keeps argument errors and other failures local", async () => {
    assert.equal(isLogRangeRefusal(new ToolInputError("jobId exceeds uint256")), false);
    assert.equal(isLogRangeRefusal(new Error("execution reverted")), false);
    assert.equal(isLogRangeRefusal(refusal), true);
    const asked: string[] = [];
    const tool = wrapped(() => Promise.reject(new Error("execution reverted")), ok("{}"), asked);
    await assert.rejects(tool.run({}), /execution reverted/);
    assert.equal(asked.length, 0);
  });

  it("reports the local error when the hosted server fails too", async () => {
    const tool = wrapped(() => Promise.reject(refusal), {
      content: [{ type: "text", text: "busy" }],
      isError: true,
    });
    await assert.rejects(tool.run({}), /ranges over 100 blocks/);
  });
});
