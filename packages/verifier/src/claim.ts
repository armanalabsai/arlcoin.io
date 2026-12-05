// A claim anyone can have checked: "this repository's tests pass at this commit". The spec writes
// one fixed line when they do, so the expected result is known before anyone runs it: the request
// names that hash as its deliverable, and validators approve only if their own run produces it.
// Made for work an AI assistant says it finished: the claim is checked, not believed.

import type { Hex } from "viem";

import { NODE_IMAGE, VERIFIER_DIGEST, type TestRunInput } from "./make.ts";
import { RESULT_VERSION, resultHash } from "./result.ts";
import { parseSpec, specHash, type ReexecSpec } from "./spec.ts";

/** The official Python 3.12 image (slim), pinned by digest. */
export const PYTHON_IMAGE =
  "docker.io/library/python@sha256:5b5fe805d367f8f5a359ded6ab2652b7f9a206453ee6ee789c0045ba6ec15016";

export const CLAIM_RUNTIMES = ["node", "python"] as const;
export type ClaimRuntime = (typeof CLAIM_RUNTIMES)[number];

/** The file a passing run writes, and its content. */
export const PASS_OUTPUT = "result.txt";
export const PASS_TEXT = "tests-pass\n";
/** SHA-256 of PASS_TEXT (checked against node:crypto in the tests). */
export const PASS_SHA256 = "214f11481fab37ae216ef1393dec8a1070ebfaa9ca71e8d33d57245a7737b37b";

const WRITE_PASS = `echo tests-pass > /out/${PASS_OUTPUT}`;

/**
 * What runs for each runtime. A run with no test at all does not pass: Node's summary must count
 * at least one passing test, and Python's unittest exits non-zero when it finds none. The
 * container has no network, so the tests must run from the checkout alone.
 */
export const CLAIM_COMMANDS: Record<ClaimRuntime, { image: string; command: string[] }> = {
  node: {
    image: NODE_IMAGE,
    command: [
      "sh",
      "-c",
      "node --test --test-reporter=tap > /tmp/tap.txt 2>&1 && " +
        `grep -Eq '^# pass [1-9]' /tmp/tap.txt && ${WRITE_PASS}`,
    ],
  },
  python: {
    image: PYTHON_IMAGE,
    command: ["sh", "-c", `python -m unittest discover > /tmp/log.txt 2>&1 && ${WRITE_PASS}`],
  },
};

export interface TestsPassInput extends TestRunInput {
  /** Which test runner checks the claim (default "node"). */
  runtime?: ClaimRuntime;
}

/** The spec of the claim "the tests of `repository` pass at `commit`". */
export function testsPassSpec(input: TestsPassInput): ReexecSpec {
  const runtime = input.runtime ?? "node";
  const preset = CLAIM_COMMANDS[runtime];
  const directory = (input.directory ?? "")
    .split("/")
    .filter((part) => part !== "")
    .join("/");
  return parseSpec({
    version: "arl-reexec/1",
    container_digest: preset.image,
    inputs: [{ kind: "git", path: "repo", url: input.repository, commit: input.commit }],
    command: [...preset.command],
    workdir: directory === "" ? "repo" : `repo/${directory}`,
    env: { TZ: "UTC" },
    outputs: [PASS_OUTPUT],
    limits: { seconds: input.seconds ?? 300, memory_mb: input.memoryMb ?? 512, cpus: 1 },
    expected_exit_code: 0,
    verifier_digest: VERIFIER_DIGEST,
  });
}

/** The result hash of a passing run of `spec`: the deliverable a tests-pass request names. */
export function passDeliverable(spec: ReexecSpec): Hex {
  return resultHash({
    version: RESULT_VERSION,
    spec_hash: specHash(spec),
    exit_code: 0,
    timed_out: false,
    outputs: [{ path: PASS_OUTPUT, sha256: PASS_SHA256 }],
  });
}
