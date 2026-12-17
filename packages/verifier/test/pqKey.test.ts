import { strict as assert } from "node:assert";
import { mkdtemp, readFile, stat } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import process from "node:process";
import { describe, it } from "node:test";

import { privateKeyToAccount } from "viem/accounts";

import { checkPostQuantum, parseSignedVerdict } from "@arl/protocol";

import { loadPqKey } from "../src/pqKey.ts";
import { signVerdict } from "../src/queueWorker.ts";

const account = privateKeyToAccount(
  "0x59c6995e998f97a5a0044966f0945389dc9e86dae88c7a8412f4603b6b78690d",
);
const H = (n: number): `0x${string}` => `0x${n.toString(16).padStart(64, "0")}`;

describe("validator post-quantum key (arl-pq/1)", () => {
  it("makes the key once, keeps it in its own file and reads the same key back", async () => {
    const path = join(await mkdtemp(join(tmpdir(), "arl-pq-")), "pq-key.json");
    const first = await loadPqKey(path, account);
    const again = await loadPqKey(path, account);
    assert.deepEqual(again, first);
    const saved = JSON.parse(await readFile(path, "utf8")) as Record<string, unknown>;
    assert.equal(saved.algorithm, "ML-DSA-87");
    if (process.platform !== "win32") assert.equal((await stat(path)).mode & 0o077, 0);
  });

  it("refuses a key file of another kind", async () => {
    const dir = await mkdtemp(join(tmpdir(), "arl-pq-"));
    const path = join(dir, "pq-key.json");
    const { writeFile } = await import("node:fs/promises");
    await writeFile(path, JSON.stringify({ version: "x" }));
    await assert.rejects(loadPqKey(path, account), /not an arl-pq\/1 key/);
  });

  it("signs each verdict with both keys, and the result verifies", async () => {
    const path = join(await mkdtemp(join(tmpdir(), "arl-pq-")), "pq-key.json");
    const pq = await loadPqKey(path, account);
    const signed = await signVerdict(
      account,
      8453,
      "0xa1EC6b1b64C406D978761CfFCE6cafbBE1D2410E",
      {
        requestId: H(1),
        specHash: H(2),
        deliverable: H(3),
        approve: true,
        evidence: H(4),
        issuedAt: 1_800_000_000n,
      },
      pq,
    );
    const parsed = parseSignedVerdict(JSON.parse(JSON.stringify(signed)));
    assert.equal(await checkPostQuantum(parsed), true);
  });
});
