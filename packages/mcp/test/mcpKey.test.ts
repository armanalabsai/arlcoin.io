import { strict as assert } from "node:assert";
import { readFileSync } from "node:fs";
import { describe, it } from "node:test";
import { fileURLToPath } from "node:url";

import { mcpKeyGate } from "../src/mcpKey.ts";
import { sha256Hex, type CheckAccount } from "../src/paidChecks.ts";

const URL_ = "https://arlcoin.io/mcp";
const account = (extra: Partial<CheckAccount> = {}): CheckAccount => ({
  name: "listing",
  plan: "pay",
  freeUntil: 0,
  ...extra,
});

async function storeOf(keys: Record<string, CheckAccount>) {
  const byHash = new Map<string, CheckAccount>();
  for (const [key, value] of Object.entries(keys)) byHash.set(await sha256Hex(key), value);
  return { account: (hash: string) => Promise.resolve(byHash.get(hash)) };
}
const post = (headers: Record<string, string> = {}) =>
  new Request(URL_, { method: "POST", headers, body: "{}" });

describe("the MCP endpoint's optional key", () => {
  it("lets a request without a key through, as before", async () => {
    assert.equal(await mcpKeyGate(post(), await storeOf({})), undefined);
    assert.equal(await mcpKeyGate(post(), undefined), undefined);
  });

  it("accepts a known key in x-arl-key or as a bearer token", async () => {
    const store = await storeOf({ "key-one": account() });
    assert.equal(await mcpKeyGate(post({ "x-arl-key": "key-one" }), store), undefined);
    assert.equal(await mcpKeyGate(post({ authorization: "Bearer key-one" }), store), undefined);
    assert.equal(await mcpKeyGate(post({ authorization: "bearer   key-one" }), store), undefined);
  });

  it("refuses a key it does not know, so a listing can prove its key is checked", async () => {
    const refused = await mcpKeyGate(post({ "x-arl-key": "nope" }), await storeOf({}));
    assert.ok(refused);
    assert.equal(refused.status, 401);
    assert.equal(refused.headers.get("www-authenticate"), 'Bearer realm="ARL MCP"');
    assert.equal(refused.headers.get("access-control-allow-origin"), "*");
    assert.deepEqual(await refused.json(), { error: "unknown key" });
    const bearer = await mcpKeyGate(post({ authorization: "Bearer nope" }), await storeOf({}));
    assert.equal(bearer?.status, 401);
  });

  it("refuses a revoked key", async () => {
    const store = await storeOf({ gone: account({ revokedAt: 1_800_000_000 }) });
    const refused = await mcpKeyGate(post({ "x-arl-key": "gone" }), store);
    assert.ok(refused);
    assert.equal(refused.status, 401);
    assert.deepEqual(await refused.json(), { error: "this key was revoked" });
  });

  it("says it cannot check a key when the key store is away, never lets it pass unchecked", async () => {
    const refused = await mcpKeyGate(post({ "x-arl-key": "key-one" }), undefined);
    assert.equal(refused?.status, 503);
    const broken = { account: async () => Promise.reject(new Error("db")) };
    assert.equal((await mcpKeyGate(post({ "x-arl-key": "key-one" }), broken))?.status, 503);
  });

  it("ignores an authorization header that is not a bearer token, and a preflight", async () => {
    const store = await storeOf({});
    assert.equal(await mcpKeyGate(post({ authorization: "Basic abc" }), store), undefined);
    const preflight = new Request(URL_, { method: "OPTIONS", headers: { "x-arl-key": "nope" } });
    assert.equal(await mcpKeyGate(preflight, store), undefined);
  });
});

describe("the hosted MCP entry", () => {
  const hosted = readFileSync(
    fileURLToPath(new URL("../../../functions/mcp.js", import.meta.url)),
    "utf8",
  );

  it("checks a key that is sent before it serves the request, with the tested gate", () => {
    assert.match(hosted, /import \{ mcpKeyGate \} from "\.\.\/packages\/mcp\/src\/mcpKey\.ts";/);
    const gate = hosted.search(/await mcpKeyGate\(\s*request,/);
    assert.ok(gate > 0 && gate < hosted.indexOf("return handleMcpHttp(request, tools)"));
    assert.match(hosted, /if \(refused\) return refused;/);
  });
});
