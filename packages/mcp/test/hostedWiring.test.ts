// The hosted Pages function wires the queue and the paid checks by hand, in plain JavaScript that
// no type check reads. Security report 2026-12-27: its own copy of the transfer reader left out
// the sender, so after fee payments were bound to the sending wallet no payer could claim one.
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { describe, it } from "node:test";
import { fileURLToPath } from "node:url";

import { transferReader } from "../src/queueEnv.ts";

const hosted = readFileSync(
  fileURLToPath(new URL("../../../functions/api/v1/[[path]].js", import.meta.url)),
  "utf8",
);

describe("the hosted wiring of fee payments", () => {
  it("reads transfers with the tested reader, not with a copy of its own", () => {
    assert.match(hosted, /const readTransfers = transferReader\(chain\);/);
    assert.doesNotMatch(hosted, /function readTransfers/);
    assert.doesNotMatch(hosted, /TRANSFER_TOPIC/);
  });

  it("names the wallet a transfer left", async () => {
    const pad = (a: string) => `0x${"0".repeat(24)}${a.slice(2)}` as const;
    const from = `0x${"11".repeat(20)}` as const;
    const to = `0x${"22".repeat(20)}` as const;
    const read = transferReader(
      {
        getTransactionReceipt: () =>
          Promise.resolve({
            status: "success",
            blockNumber: 1n,
            logs: [
              {
                address: `0x${"33".repeat(20)}`,
                topics: [
                  "0xddf252ad1be2c89b69c2b068fc378daa952ba7f163c4a11628f55a4df523b3ef",
                  pad(from),
                  pad(to),
                ],
                data: "0x2710",
              },
            ],
          }),
        getBlock: () => Promise.resolve({ timestamp: 1_000n }),
      } as never,
      () => 1_060,
    );
    const [t] = await read(`0x${"ab".repeat(32)}`);
    assert.ok(t);
    assert.equal(t.from.toLowerCase(), from);
    assert.equal(t.to.toLowerCase(), to);
    assert.equal(t.amount, 10_000n);
  });
});

// Security report 2026-12-27: a classroom hand-in named a check by its public id. The classroom
// now opens the check itself, which only works when the hosted function gives it the opener.
describe("the hosted wiring of the classroom", () => {
  it("gives the classroom the tested opener on the served tools", () => {
    assert.match(hosted, /open: checkOpener\(tools\),/);
    assert.match(hosted, /import \{\s+CLASSROOM_PATH,\s+checkOpener,/);
  });
});
