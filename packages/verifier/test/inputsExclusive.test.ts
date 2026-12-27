// A file input is written only where nothing stands yet. Security report 2026-12-27: on a file
// system that ignores case a file input could land on a symlink a git input had checked out, and
// the write followed it out of the work directory.
import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import { mkdtemp, readFile, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { describe, it } from "node:test";

import { InputError, materialize, type Fetcher } from "../src/inputs.ts";
import type { ReexecSpec } from "../src/spec.ts";

const DATA = Buffer.from("pinned bytes");
const fetcher: Fetcher = {
  file: () => Promise.resolve(DATA),
  git: () => Promise.reject(new Error("no git in this test")),
};
const spec = {
  inputs: [
    {
      kind: "file",
      path: "a.txt",
      url: "https://x.y/a",
      sha256: createHash("sha256").update(DATA).digest("hex"),
    },
  ],
} as unknown as ReexecSpec;

describe("a file input", () => {
  it("is written into an empty place", async () => {
    const dir = await mkdtemp(join(tmpdir(), "arl-inputs-"));
    try {
      await materialize(spec, dir, fetcher);
      assert.equal(await readFile(join(dir, "a.txt"), "utf8"), "pinned bytes");
    } finally {
      await rm(dir, { recursive: true, force: true });
    }
  });

  it("never replaces what already stands at its path", async () => {
    const dir = await mkdtemp(join(tmpdir(), "arl-inputs-"));
    try {
      await writeFile(join(dir, "a.txt"), "already here");
      await assert.rejects(materialize(spec, dir, fetcher), InputError);
      assert.equal(await readFile(join(dir, "a.txt"), "utf8"), "already here");
    } finally {
      await rm(dir, { recursive: true, force: true });
    }
  });
});
