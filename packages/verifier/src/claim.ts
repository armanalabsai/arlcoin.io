// A claim anyone can have checked: "this repository's tests pass at this commit". The spec writes
// one fixed line when they do, so the expected result is known before anyone runs it: the request
// names that hash as its deliverable, and validators approve only if their own run produces it.
// Made for work an AI assistant says it finished: the claim is checked, not believed.

import type { Hex } from "viem";

import { NODE_IMAGE, VERIFIER_DIGEST, type TestRunInput } from "./make.ts";
import { RESULT_VERSION, resultHash } from "./result.ts";
import { PIP_TARGET, parseSpec, specHash, type InstallKind, type ReexecSpec } from "./spec.ts";

/** The official Python 3.12 image (slim), pinned by digest. */
export const PYTHON_IMAGE =
  "docker.io/library/python@sha256:5b5fe805d367f8f5a359ded6ab2652b7f9a206453ee6ee789c0045ba6ec15016";

export const CLAIM_RUNTIMES = ["node", "python", "npm", "pytest"] as const;
export type ClaimRuntime = (typeof CLAIM_RUNTIMES)[number];

/** The file a passing run writes, and its content. */
export const PASS_OUTPUT = "result.txt";
export const PASS_TEXT = "tests-pass\n";
/** SHA-256 of PASS_TEXT (checked against node:crypto in the tests). */
export const PASS_SHA256 = "214f11481fab37ae216ef1393dec8a1070ebfaa9ca71e8d33d57245a7737b37b";

const WRITE_PASS = `echo tests-pass > /out/${PASS_OUTPUT}`;

interface ClaimPreset {
  image: string;
  command: string[];
  /** Dependencies the validators install first (with network; the tests still run without). */
  install?: InstallKind;
  env?: Record<string, string>;
  /** Defaults for a run that carries its dependencies. */
  seconds?: number;
  memoryMb?: number;
}

/**
 * What runs for each runtime. "node" and "python" run from the checkout alone, with no install:
 * a run with no test at all does not pass (Node's summary must count at least one passing test,
 * Python's unittest exits non-zero when it finds none). "npm" installs the locked dependencies
 * (package-lock.json, npm registry only, no package scripts) and runs the project's own
 * `npm test`; "pytest" installs requirements.txt (wheels from PyPI) and runs pytest, which exits
 * non-zero when it collects no test. The tests themselves always run without network.
 */
export const CLAIM_COMMANDS: Record<ClaimRuntime, ClaimPreset> = {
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
  npm: {
    image: NODE_IMAGE,
    install: "npm",
    command: ["sh", "-c", `npm test > /tmp/log.txt 2>&1 && ${WRITE_PASS}`],
    env: { CI: "true", NPM_CONFIG_UPDATE_NOTIFIER: "false" },
    seconds: 600,
    memoryMb: 1024,
  },
  pytest: {
    image: PYTHON_IMAGE,
    install: "pip",
    command: [
      "sh",
      "-c",
      `PYTHONPATH="$PWD/${PIP_TARGET}" python -m pytest -q -p no:cacheprovider > /tmp/log.txt 2>&1 && ${WRITE_PASS}`,
    ],
    env: { CI: "true" },
    seconds: 600,
    memoryMb: 1024,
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
    ...(preset.install !== undefined ? { install: preset.install } : {}),
    env: { TZ: "UTC", ...preset.env },
    outputs: [PASS_OUTPUT],
    limits: {
      seconds: input.seconds ?? preset.seconds ?? 300,
      memory_mb: input.memoryMb ?? preset.memoryMb ?? 512,
      cpus: 1,
    },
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
