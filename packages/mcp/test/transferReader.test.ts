import { strict as assert } from "node:assert";
import { describe, it } from "node:test";

import { PAYMENT_MAX_AGE_S, transferReader } from "../src/queueEnv.ts";

const TOPIC = "0xddf252ad1be2c89b69c2b068fc378daa952ba7f163c4a11628f55a4df523b3ef";
const TO = "0x4d9be214f71b391574a3a8dbe145aef142eb0c13";
const HASH = `0x${"ab".repeat(32)}` as const;
const NOW = 1_800_000_000;

function chain(minedAt: number) {
  return {
    getTransactionReceipt: () =>
      Promise.resolve({
        status: "success",
        blockNumber: 10n,
        logs: [
          {
            address: "0x833589fcd6edb6e08f4c7c32d4f71b54bda02913" as const,
            topics: [TOPIC, `0x${"0".repeat(64)}`, `0x${"0".repeat(24)}${TO.slice(2)}`] as const,
            data: "0x2710" as const,
          },
        ],
      }),
    getBlock: () => Promise.resolve({ timestamp: BigInt(minedAt) }),
  };
}

// Security report 2026-12-14 (M-08): a transfer the recipient received long ago is no fee.
describe("transferReader", () => {
  it("reads the transfers of a recent payment", async () => {
    const read = transferReader(chain(NOW - 60), () => NOW);
    const transfers = await read(HASH);
    assert.deepEqual(
      transfers.map((t) => [t.to, t.amount]),
      [[TO, 10_000n]],
    );
  });

  it("reads nothing from a payment older than the limit", async () => {
    const read = transferReader(chain(NOW - PAYMENT_MAX_AGE_S - 1), () => NOW);
    assert.deepEqual(await read(HASH), []);
  });
});
