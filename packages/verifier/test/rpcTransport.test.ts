import assert from "node:assert/strict";
import { createServer, type Server } from "node:http";
import type { AddressInfo } from "node:net";
import { after, before, describe, it } from "node:test";

import { createPublicClient } from "viem";

import { rpcTransport } from "../src/chain.ts";

// Two local JSON-RPC endpoints: the first always fails with 503, the second answers.
let down: Server;
let up: Server;
const url = (s: Server) => `http://127.0.0.1:${(s.address() as AddressInfo).port}`;

describe("rpcTransport", () => {
  before(async () => {
    down = createServer((_req, res) => {
      res.writeHead(503).end();
    });
    up = createServer((req, res) => {
      let body = "";
      req.on("data", (c: Buffer) => (body += c.toString()));
      req.on("end", () => {
        const { id } = JSON.parse(body) as { id: number };
        res.writeHead(200, { "content-type": "application/json" });
        res.end(JSON.stringify({ jsonrpc: "2.0", id, result: "0x2105" }));
      });
    });
    await Promise.all([
      new Promise<void>((r) => down.listen(0, "127.0.0.1", r)),
      new Promise<void>((r) => up.listen(0, "127.0.0.1", r)),
    ]);
  });
  after(() => {
    down.close();
    up.close();
  });

  it("moves to the next endpoint of a comma-separated list when one fails", async () => {
    const client = createPublicClient({ transport: rpcTransport(`${url(down)}, ${url(up)}`) });
    assert.equal(await client.getChainId(), 8453);
  });

  it("uses a single endpoint as it is", async () => {
    const client = createPublicClient({ transport: rpcTransport(url(up)) });
    assert.equal(await client.getChainId(), 8453);
  });
});
