import assert from "node:assert/strict";
import { describe, it } from "node:test";

import { asSchema, generateText, isStepCount } from "ai";
import { MockLanguageModelV4 } from "ai/test";

import { ARL_TOOL_NAMES, arlGetAgent, arlTools } from "../src/index.ts";

const AGENT = {
  agentId: "1221687",
  registered: true,
  record: { approved: 3, rejected: 0, expired: 0 },
};

/** A fetch that answers like the Agent API and remembers what it was asked. */
function fakeApi() {
  const calls: string[] = [];
  const fetchFn = ((url: string | URL) => {
    calls.push(String(url));
    if (String(url).endsWith("/agents/1221687")) {
      return Promise.resolve(new Response(JSON.stringify(AGENT), { status: 200 }));
    }
    return Promise.resolve(
      new Response(JSON.stringify({ error: "agent not found" }), { status: 404 }),
    );
  }) as typeof fetch;
  return { calls, fetchFn };
}

const usage = {
  inputTokens: { total: 1, noCache: 1, cacheRead: 0, cacheWrite: 0 },
  outputTokens: { total: 1, text: 1, reasoning: 0 },
};

describe("arl-ai-sdk", () => {
  it("offers the eight read tools and nothing that spends", () => {
    const tools = arlTools({ publicClient: {} });
    assert.deepEqual(Object.keys(tools).sort(), Object.values(ARL_TOOL_NAMES).sort());
    for (const t of Object.values(tools)) {
      assert.equal(typeof t.execute, "function");
      assert.ok(t.description && t.description.length > 20);
    }
    assert.ok(!Object.keys(tools).some((k) => /open/i.test(k)));
  });

  it("gives the model a JSON Schema without zod", async () => {
    const schema = await asSchema(arlTools({ publicClient: {} }).arlGetAgent.inputSchema)
      .jsonSchema;
    assert.deepEqual(schema, {
      type: "object",
      properties: {
        agentId: {
          type: "string",
          pattern: "^[0-9]+$",
          description: "The agent's ERC-8004 number on Base, decimal, for example 1221687",
        },
      },
      required: ["agentId"],
      additionalProperties: false,
    });
  });

  it("reads an agent's record through the Agent API", async () => {
    const { calls, fetchFn } = fakeApi();
    const t = arlGetAgent({ fetch: fetchFn, api: "https://api.test/v1", publicClient: {} });
    const out: unknown = await t.execute?.(
      { agentId: "1221687" },
      { toolCallId: "1", messages: [], context: {} },
    );
    assert.deepEqual(out, AGENT);
    assert.deepEqual(calls, ["https://api.test/v1/agents/1221687"]);
  });

  it("passes the API's refusal on as an error", async () => {
    const { fetchFn } = fakeApi();
    const t = arlGetAgent({ fetch: fetchFn, api: "https://api.test/v1", publicClient: {} });
    await assert.rejects(
      () =>
        t.execute?.(
          { agentId: "7" },
          { toolCallId: "1", messages: [], context: {} },
        ) as Promise<unknown>,
      /agent not found/,
    );
  });

  it("runs inside generateText: the model calls the tool and reads the answer", async () => {
    const { calls, fetchFn } = fakeApi();
    let step = 0;
    const model = new MockLanguageModelV4({
      doGenerate: () => {
        step++;
        if (step === 1) {
          return Promise.resolve({
            content: [
              {
                type: "tool-call",
                toolCallId: "call-1",
                toolName: "arlGetAgent",
                input: JSON.stringify({ agentId: "1221687" }),
              },
            ],
            finishReason: { unified: "tool-calls", raw: undefined },
            usage,
            warnings: [],
          });
        }
        return Promise.resolve({
          content: [{ type: "text", text: "Agent 1221687 has 3 approved verified jobs." }],
          finishReason: { unified: "stop", raw: undefined },
          usage,
          warnings: [],
        });
      },
    });
    const result = await generateText({
      model,
      prompt: "Can I trust agent 1221687?",
      tools: arlTools({ fetch: fetchFn, api: "https://api.test/v1", publicClient: {} }),
      stopWhen: isStepCount(3),
    });
    assert.equal(result.text, "Agent 1221687 has 3 approved verified jobs.");
    const toolResult = result.steps.flatMap((s) => s.toolResults)[0];
    assert.ok(toolResult);
    assert.equal(toolResult.toolName, "arlGetAgent");
    assert.deepEqual(toolResult.output, AGENT);
    assert.equal(calls.length, 1);
  });

  it("rejects input that does not match the schema before calling anything", async () => {
    const { calls, fetchFn } = fakeApi();
    let step = 0;
    const model = new MockLanguageModelV4({
      doGenerate: () => {
        step++;
        return Promise.resolve(
          step === 1
            ? {
                content: [
                  {
                    type: "tool-call",
                    toolCallId: "call-1",
                    toolName: "arlGetAgent",
                    input: JSON.stringify({ agentId: "not-a-number" }),
                  },
                ],
                finishReason: { unified: "tool-calls", raw: undefined },
                usage,
                warnings: [],
              }
            : {
                content: [{ type: "text", text: "done" }],
                finishReason: { unified: "stop", raw: undefined },
                usage,
                warnings: [],
              },
        );
      },
    });
    await generateText({
      model,
      prompt: "x",
      tools: arlTools({ fetch: fetchFn, api: "https://api.test/v1", publicClient: {} }),
      stopWhen: isStepCount(3),
    }).catch(() => undefined);
    assert.equal(calls.length, 0);
  });
});
