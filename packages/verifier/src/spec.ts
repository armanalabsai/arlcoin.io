// arl-reexec/1: the job spec of a deterministic re-execution job (docs/reexecution-spec.md).
// Its keccak256 over canonical JSON is the `specHash` the client commits on-chain when it
// configures the job; a validator refuses to run a spec whose hash differs.

import type { Hex } from "viem";

import { canonicalHash } from "./canonical.ts";

export const SPEC_VERSION = "arl-reexec/1";

export interface GitInput {
  kind: "git";
  /** Where the checkout goes, relative to /work. */
  path: string;
  url: string;
  /** Full commit id (40 hex characters for SHA-1, 64 for SHA-256 repositories). */
  commit: string;
}

export interface FileInput {
  kind: "file";
  path: string;
  url: string;
  /** SHA-256 of the file, lowercase hex. */
  sha256: string;
}

export type Input = GitInput | FileInput;

export interface Limits {
  seconds: number;
  memory_mb: number;
  cpus: number;
}

/**
 * Dependency installs a runner knows. The spec only names one: the command itself is the
 * runner's (docker.ts), because it is the one step that runs with network access.
 */
export const INSTALL_KINDS = ["npm", "pip"] as const;
export type InstallKind = (typeof INSTALL_KINDS)[number];
/** Where the "pip" install puts the packages, relative to the workdir. */
export const PIP_TARGET = ".arl-deps";

export interface ReexecSpec {
  version: typeof SPEC_VERSION;
  /** Image reference pinned by digest: `name@sha256:<64 hex>`. */
  container_digest: string;
  inputs: Input[];
  /** argv: the first element is the entrypoint; no shell is involved. */
  command: string[];
  /** Working directory relative to /work. */
  workdir: string;
  /**
   * If set, the runner installs the pinned dependencies in `workdir` before the command, in the
   * same image, with network access and without running any code of the job. The command itself
   * still runs without network.
   */
  install?: InstallKind;
  /** The complete environment of the job (plus HOME=/tmp, set by every runner). */
  env: Record<string, string>;
  /** Files the job writes under /out; their hashes form the result. */
  outputs: string[];
  limits: Limits;
  /** If set, the job is accepted only with this exit code. */
  expected_exit_code?: number;
  /** If set, the job is accepted only if its result hash equals it. */
  expected_output_hash?: Hex;
  /** Digest of the verifier build that checks the job (for example this package's image). */
  verifier_digest: string;
}

export class SpecError extends Error {
  override name = "SpecError";
}

const IMAGE = /^[a-z0-9][a-z0-9._\-/:]*@sha256:[0-9a-f]{64}$/;
const DIGEST = /^sha256:[0-9a-f]{64}$/;
const SHA256 = /^[0-9a-f]{64}$/;
const COMMIT = /^([0-9a-f]{40}|[0-9a-f]{64})$/;
const HASH = /^0x[0-9a-f]{64}$/;
const ENV_KEY = /^[A-Z_][A-Z0-9_]*$/;
const PATH = /^[A-Za-z0-9._-]+(\/[A-Za-z0-9._-]+)*$/;
const URL_SCHEMES = ["https:", "ipfs:"];

export const LIMIT_BOUNDS = {
  seconds: [1, 3600],
  memory_mb: [64, 65_536],
  cpus: [1, 64],
} as const;

const SPEC_KEYS = new Set([
  "version",
  "container_digest",
  "inputs",
  "command",
  "workdir",
  "install",
  "env",
  "outputs",
  "limits",
  "expected_exit_code",
  "expected_output_hash",
  "verifier_digest",
]);

function isRecord(v: unknown): v is Record<string, unknown> {
  return typeof v === "object" && v !== null && !Array.isArray(v);
}

function onlyKeys(v: Record<string, unknown>, allowed: readonly string[], what: string): void {
  for (const k of Object.keys(v)) {
    if (!allowed.includes(k)) throw new SpecError(`${what}: unknown field ${k}`);
  }
}

function str(v: unknown, what: string): string {
  if (typeof v !== "string" || v.length === 0) throw new SpecError(`${what} must be a string`);
  return v;
}

/** A relative path inside its mount: no leading slash, no `.` or `..` segment. */
export function checkPath(p: unknown, what: string): string {
  const s = str(p, what);
  // A segment that ends in a dot is the same file without it on Windows ("repo." is "repo").
  if (
    !PATH.test(s) ||
    s.split("/").some((seg) => seg === "." || seg === ".." || seg.endsWith("."))
  ) {
    throw new SpecError(
      `${what} must be a relative path without . or .. and no segment ending in a dot`,
    );
  }
  return s;
}

/**
 * A path as a file system that ignores case sees it. Validators run on Windows and macOS too,
 * where "Repo" and "repo" are one directory: paths are compared this way, so a spec means the
 * same work tree on every host (security report 2026-12-27).
 */
const folded = (p: string): string => p.toLowerCase();

function url(v: unknown, what: string): string {
  const s = str(v, what);
  let parsed: URL;
  try {
    parsed = new URL(s);
  } catch {
    throw new SpecError(`${what} is not a URL`);
  }
  if (!URL_SCHEMES.includes(parsed.protocol)) throw new SpecError(`${what} must be https or ipfs`);
  return s;
}

function int(v: unknown, [min, max]: readonly [number, number], what: string): number {
  if (typeof v !== "number" || !Number.isInteger(v) || v < min || v > max) {
    throw new SpecError(`${what} must be an integer from ${min} to ${max}`);
  }
  return v;
}

function input(v: unknown, i: number): Input {
  const what = `inputs[${i}]`;
  if (!isRecord(v)) throw new SpecError(`${what} must be an object`);
  if (v.kind === "git") {
    onlyKeys(v, ["kind", "path", "url", "commit"], what);
    const commit = str(v.commit, `${what}.commit`);
    if (!COMMIT.test(commit)) throw new SpecError(`${what}.commit must be a full commit id`);
    return {
      kind: "git",
      path: checkPath(v.path, `${what}.path`),
      url: url(v.url, `${what}.url`),
      commit,
    };
  }
  if (v.kind === "file") {
    onlyKeys(v, ["kind", "path", "url", "sha256"], what);
    const sha256 = str(v.sha256, `${what}.sha256`);
    if (!SHA256.test(sha256)) throw new SpecError(`${what}.sha256 must be 64 lowercase hex`);
    return {
      kind: "file",
      path: checkPath(v.path, `${what}.path`),
      url: url(v.url, `${what}.url`),
      sha256,
    };
  }
  throw new SpecError(`${what}.kind must be git or file`);
}

/**
 * Most inputs and outputs a spec may declare. Every input is fetched before the run, each under
 * its own deadline, so their number bounds how long a job can take before its vote (security
 * report 2026-11-20); real jobs need a handful.
 */
export const MAX_INPUTS = 32;
export const MAX_OUTPUTS = 64;

/**
 * The largest run a validator re-executes. A spec names its own limits, up to an hour, 64 GiB and
 * 64 CPUs, and whoever writes the spec is not the one who runs it: a validator takes only a spec
 * inside limits its operator chose (security report 2026-12-29).
 */
export interface RunPolicy {
  /** Longest run a spec may ask for (seconds). */
  maxSeconds: number;
  /** Most memory a spec may ask for (MiB). */
  maxMemoryMb: number;
  /** Most CPUs a spec may ask for. */
  maxCpus: number;
}

export const DEFAULT_RUN_POLICY: RunPolicy = { maxSeconds: 600, maxMemoryMb: 2048, maxCpus: 2 };

/**
 * The operator's limits, from ARL_MAX_RUN_SECONDS, ARL_MAX_RUN_MEMORY_MB and ARL_MAX_RUN_CPUS; a
 * value that is not set keeps its default.
 */
export function runPolicyFromEnv(env: Record<string, string | undefined>): RunPolicy {
  const read = (name: string, fallback: number): number => {
    const text = env[name];
    if (text === undefined || text === "") return fallback;
    if (!/^[1-9]\d{0,8}$/.test(text)) throw new Error(`${name} must be a whole number above 0`);
    return Number(text);
  };
  return {
    maxSeconds: read("ARL_MAX_RUN_SECONDS", DEFAULT_RUN_POLICY.maxSeconds),
    maxMemoryMb: read("ARL_MAX_RUN_MEMORY_MB", DEFAULT_RUN_POLICY.maxMemoryMb),
    maxCpus: read("ARL_MAX_RUN_CPUS", DEFAULT_RUN_POLICY.maxCpus),
  };
}

/** Why `policy` refuses to run `spec`, or null when it may run. */
export function runProblem(spec: Pick<ReexecSpec, "limits">, policy: RunPolicy): string | null {
  if (spec.limits.seconds > policy.maxSeconds)
    return "spec asks for a longer run than this validator gives";
  if (spec.limits.memory_mb > policy.maxMemoryMb)
    return "spec asks for more memory than this validator gives";
  if (spec.limits.cpus > policy.maxCpus) return "spec asks for more CPUs than this validator gives";
  return null;
}

/** Validates an untrusted spec and returns it typed. Unknown fields are refused. */
/** True when a number outside the JSON strings has a fraction or an exponent. One linear pass. */
function hasFractionOrExponent(text: string): boolean {
  let inString = false;
  for (let i = 0; i < text.length; i++) {
    const c = text[i];
    if (inString) {
      if (c === "\\") i++;
      else if (c === '"') inString = false;
    } else if (c === '"') {
      inString = true;
    } else if ((c === "." || c === "e" || c === "E") && /[0-9]/.test(text[i - 1] ?? "")) {
      return true;
    }
  }
  return false;
}

/**
 * Parses a spec from its JSON text. Security report 2026-12-13: JSON.parse reads `1.0` as `1`, so
 * the TypeScript verifier hashed a spec the Python SDK refuses; a number written with a fraction or
 * an exponent is refused here too, so every implementation agrees on the same spec.
 */
export function parseSpecText(text: string): ReexecSpec {
  if (hasFractionOrExponent(text)) {
    throw new SpecError("numbers must be integers written without a fraction or an exponent");
  }
  let raw: unknown;
  try {
    raw = JSON.parse(text);
  } catch {
    throw new SpecError("the spec is not JSON");
  }
  return parseSpec(raw);
}

export function parseSpec(raw: unknown): ReexecSpec {
  if (!isRecord(raw)) throw new SpecError("spec must be an object");
  onlyKeys(raw, [...SPEC_KEYS], "spec");
  if (raw.version !== SPEC_VERSION) throw new SpecError(`version must be ${SPEC_VERSION}`);

  const image = str(raw.container_digest, "container_digest");
  if (!IMAGE.test(image)) throw new SpecError("container_digest must be name@sha256:<64 hex>");
  const verifier = str(raw.verifier_digest, "verifier_digest");
  if (!DIGEST.test(verifier) && !IMAGE.test(verifier)) {
    throw new SpecError("verifier_digest must be sha256:<64 hex> or name@sha256:<64 hex>");
  }

  if (!Array.isArray(raw.inputs)) throw new SpecError("inputs must be an array");
  if (raw.inputs.length > MAX_INPUTS) throw new SpecError(`at most ${MAX_INPUTS} inputs`);
  const inputs = raw.inputs.map(input);
  const paths = inputs.map((x) => folded(x.path));
  for (const [i, p] of paths.entries()) {
    if (paths.some((q, j) => j !== i && (q === p || q.startsWith(`${p}/`)))) {
      throw new SpecError(`input paths overlap: ${inputs[i]?.path ?? p}`);
    }
  }

  if (!Array.isArray(raw.command) || raw.command.length === 0) {
    throw new SpecError("command must be a non-empty array");
  }
  const command = raw.command.map((c, i) => {
    if (typeof c !== "string") throw new SpecError(`command[${i}] must be a string`);
    return c;
  });
  if (command[0] === "") throw new SpecError("command[0] must name the entrypoint");

  const workdir = raw.workdir === "." ? "." : checkPath(raw.workdir, "workdir");

  if (!isRecord(raw.env)) throw new SpecError("env must be an object");
  const env: Record<string, string> = {};
  for (const [k, v] of Object.entries(raw.env)) {
    if (!ENV_KEY.test(k)) throw new SpecError(`env key ${k} must match ${ENV_KEY.source}`);
    if (k === "HOME") throw new SpecError("env must not set HOME (runners set HOME=/tmp)");
    if (typeof v !== "string") throw new SpecError(`env.${k} must be a string`);
    env[k] = v;
  }

  if (!Array.isArray(raw.outputs) || raw.outputs.length === 0) {
    throw new SpecError("outputs must be a non-empty array");
  }
  if (raw.outputs.length > MAX_OUTPUTS) throw new SpecError(`at most ${MAX_OUTPUTS} outputs`);
  const outputs = raw.outputs.map((o, i) => checkPath(o, `outputs[${i}]`));
  if (new Set(outputs.map(folded)).size !== outputs.length) {
    throw new SpecError("outputs must be distinct");
  }

  if (!isRecord(raw.limits)) throw new SpecError("limits must be an object");
  onlyKeys(raw.limits, ["seconds", "memory_mb", "cpus"], "limits");
  const limits: Limits = {
    seconds: int(raw.limits.seconds, LIMIT_BOUNDS.seconds, "limits.seconds"),
    memory_mb: int(raw.limits.memory_mb, LIMIT_BOUNDS.memory_mb, "limits.memory_mb"),
    cpus: int(raw.limits.cpus, LIMIT_BOUNDS.cpus, "limits.cpus"),
  };

  const spec: ReexecSpec = {
    version: SPEC_VERSION,
    container_digest: image,
    inputs,
    command,
    workdir,
    env,
    outputs,
    limits,
    verifier_digest: verifier,
  };
  if (raw.install !== undefined) {
    if (!(INSTALL_KINDS as readonly unknown[]).includes(raw.install)) {
      throw new SpecError(`install must be one of ${INSTALL_KINDS.join(", ")}`);
    }
    spec.install = raw.install as InstallKind;
  }
  if (raw.expected_exit_code !== undefined) {
    spec.expected_exit_code = int(raw.expected_exit_code, [0, 255], "expected_exit_code");
  }
  if (raw.expected_output_hash !== undefined) {
    const h = str(raw.expected_output_hash, "expected_output_hash");
    if (!HASH.test(h)) throw new SpecError("expected_output_hash must be 0x + 64 lowercase hex");
    spec.expected_output_hash = h as Hex;
  }
  return spec;
}

/** The on-chain `specHash`: keccak256 of the canonical JSON of the validated spec. */
export function specHash(spec: ReexecSpec): Hex {
  return canonicalHash(spec);
}
