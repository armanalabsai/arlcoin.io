// Runs a spec's command in its pinned container, isolated: no network, read-only root file
// system, no capabilities, no privilege escalation, an unprivileged user, fixed memory, CPU and
// process limits, and exactly the spec's environment (plus HOME=/tmp). The image is pulled by
// digest before the run and the run itself never pulls. A spec that names an `install` gets one
// more step before its command: the runner's own install command, in the same image with the
// same limits, with network access. That step runs no code of the job (no package scripts, no
// source builds) and takes packages only from the public registry, at the versions the job pins.

import { spawn } from "node:child_process";
import { randomBytes } from "node:crypto";
import { lstat, readdir } from "node:fs/promises";
import { join } from "node:path";

import { PIP_TARGET, type InstallKind, type ReexecSpec } from "./spec.ts";

export interface RunStatus {
  exitCode: number | null;
  timedOut: boolean;
}

export interface ContainerRunner {
  /** Runs `spec.command` with `workDir` at /work and `outDir` at /out. */
  run(spec: ReexecSpec, workDir: string, outDir: string): Promise<RunStatus>;
}

/** The user the job runs as (nobody). */
export const JOB_USER = "65534:65534";

/**
 * Refuses a lockfile that names anything but the public npm registry (a git or http dependency
 * would make the installer fetch from a place the job chose), then installs exactly the locked
 * versions. Package scripts never run, and the registry flag wins over an `.npmrc` in the
 * checkout. npm reads the rest of that file whatever the flags say (security report 2026-12-25:
 * a proxy named there receives the install's requests), so an `.npmrc` between the job's
 * directory and the checkout's root may only carry settings that change how versions resolve.
 */
const NPM_INSTALL = `set -e
node -e '
const fs = require("fs");
const file = ["npm-shrinkwrap.json", "package-lock.json"].find((f) => fs.existsSync(f));
const stop = (why) => { console.error(why); process.exit(2); };
if (!file) stop("no package-lock.json: the dependencies are not pinned");
const lock = JSON.parse(fs.readFileSync(file, "utf8"));
if (typeof lock.packages !== "object" || lock.packages === null) stop("lockfileVersion 2 or 3 is needed");
for (const [path, p] of Object.entries(lock.packages)) {
  if (!path.includes("node_modules/") || p.link === true || p.inBundle === true) continue;
  if (typeof p.resolved !== "string" || !p.resolved.startsWith("https://registry.npmjs.org/")) {
    stop("not from the npm registry: " + path);
  }
}
const up = require("path");
const allowed = ["legacy-peer-deps", "strict-peer-deps", "engine-strict", "save-exact", "save-prefix", "fund", "audit", "loglevel", "progress"];
for (let dir = process.cwd(); ; dir = up.dirname(dir)) {
  const rc = up.join(dir, ".npmrc");
  if (fs.existsSync(rc)) {
    for (const line of fs.readFileSync(rc, "utf8").split(/\\r?\\n/)) {
      const row = line.trim();
      if (row === "" || row.startsWith("#") || row.startsWith(";")) continue;
      const key = row.split("=")[0].trim().toLowerCase().replace(/_/g, "-");
      if (!allowed.includes(key)) stop(".npmrc sets " + key + ": a checkout may only set " + allowed.join(", "));
    }
  }
  if (!dir.startsWith("/work/")) break;
}
'
npm ci --ignore-scripts --no-audit --no-fund --update-notifier=false --replace-registry-host=never --registry=https://registry.npmjs.org/
`;

/**
 * Accepts only plain "name, version" lines in requirements.txt (no options, addresses or paths),
 * then installs wheels from PyPI into .arl-deps next to the code, together with pytest. Source
 * distributions are refused, so nothing of the job is built or run during the install.
 */
const PIP_INSTALL = `set -e
python -c '
import re, sys
op = "(==|>=|<=|~=|!=|<|>)[A-Za-z0-9.*+!_-]+"
extras = re.escape("[") + "[A-Za-z0-9,._-]+" + re.escape("]")
name = re.compile("^[A-Za-z0-9][A-Za-z0-9._-]*(" + extras + ")?(" + op + "(," + op + ")*)?$")
try:
    rows = open("requirements.txt", encoding="utf-8").read().splitlines()
except OSError:
    sys.exit("no requirements.txt")
for row in rows:
    row = row.split("#")[0]
    if chr(92) in row or not name.match("".join(row.split(";")[0].split()) or "x"):
        sys.exit("only package names with versions are installed: " + row)
'
pip install --isolated --disable-pip-version-check --no-cache-dir --no-input --quiet --index-url https://pypi.org/simple --only-binary=:all: --target ${PIP_TARGET} -r requirements.txt pytest
`;

/** What each install runs, as argv. Fixed here: a spec can only pick one by name. */
export const INSTALL_COMMANDS: Record<InstallKind, readonly string[]> = {
  npm: ["sh", "-c", NPM_INSTALL],
  pip: ["sh", "-c", PIP_INSTALL],
};

/** Longest an install may take. */
export const INSTALL_TIMEOUT_MS = 300_000;
/** The exit code a run reports when its install step failed (the shell's "cannot execute"). */
export const INSTALL_FAILED = 126;

function runArgs(
  spec: ReexecSpec,
  name: string,
  network: "none" | "bridge",
  mounts: readonly string[],
  command: readonly string[],
): string[] {
  const [entrypoint, ...args] = command;
  if (entrypoint === undefined) throw new Error("empty command");
  const workdir = spec.workdir === "." ? "/work" : `/work/${spec.workdir}`;
  // Security report 2026-12-14: the install step, which has network access, gets none of the
  // spec's environment. Variables such as NODE_OPTIONS, PYTHONSTARTUP or PIP_INDEX_URL would
  // otherwise run the job's own code, or take packages from another registry, with the network on.
  const own = network === "none" ? spec.env : {};
  const env = Object.entries({ ...own, HOME: "/tmp" }).sort(([a], [b]) => (a < b ? -1 : 1));
  return [
    "run",
    "--rm",
    "--name",
    name,
    "--pull",
    "never",
    "--network",
    network,
    "--read-only",
    "--tmpfs",
    "/tmp:rw,exec,size=1g",
    "--cap-drop",
    "ALL",
    "--security-opt",
    "no-new-privileges",
    "--user",
    JOB_USER,
    "--memory",
    `${spec.limits.memory_mb}m`,
    "--memory-swap",
    `${spec.limits.memory_mb}m`,
    "--cpus",
    String(spec.limits.cpus),
    "--pids-limit",
    "512",
    ...mounts.flatMap((m) => ["--mount", m]),
    "--workdir",
    workdir,
    ...env.flatMap(([k, v]) => ["--env", `${k}=${v}`]),
    "--entrypoint",
    entrypoint,
    spec.container_digest,
    ...args,
  ];
}

/** Every argument of `docker run` for this spec, in order. */
export function dockerRunArgs(
  spec: ReexecSpec,
  workDir: string,
  outDir: string,
  name: string,
): string[] {
  return runArgs(
    spec,
    name,
    "none",
    [`type=bind,source=${workDir},target=/work`, `type=bind,source=${outDir},target=/out`],
    spec.command,
  );
}

/**
 * Every argument of `docker run` for the install step of this spec: the same isolation and
 * limits as the job, with network access, without /out, running the runner's own command.
 */
export function dockerInstallArgs(spec: ReexecSpec, workDir: string, name: string): string[] {
  if (spec.install === undefined) throw new Error("the spec names no install");
  return runArgs(
    spec,
    name,
    "bridge",
    [`type=bind,source=${workDir},target=/work`],
    INSTALL_COMMANDS[spec.install],
  );
}

/** Longest an image pull may take; the image is chosen by the job's client. */
export const PULL_TIMEOUT_MS = 600_000;
/**
 * Most a job may write to /work and /out together (the bind mounts have no quota of their own;
 * security report 2026-11-20). A job that writes more is killed and the run fails, which the
 * validator turns into a reject vote, before the host's disk fills.
 */
export const MAX_JOB_DISK_BYTES = 1024 * 1024 * 1024;
/** How often the job's directories are measured while it runs. */
const DISK_POLL_MS = 1_000;

function exec(docker: string, args: readonly string[], timeoutMs?: number): Promise<number | null> {
  return new Promise((resolve, reject) => {
    const child = spawn(docker, [...args], { shell: false, stdio: ["ignore", "ignore", "ignore"] });
    const timer =
      timeoutMs === undefined
        ? undefined
        : setTimeout(() => {
            child.kill("SIGKILL");
            reject(new Error(`docker ${args[0] ?? ""} took longer than ${timeoutMs} ms`));
          }, timeoutMs);
    child.on("error", (e) => {
      clearTimeout(timer);
      reject(e);
    });
    child.on("close", (code) => {
      clearTimeout(timer);
      resolve(code);
    });
  });
}

/** Bytes under `dir` (regular files, symlinks not followed), stopping once `limit` is passed. */
export async function diskUsage(dir: string, limit = Number.POSITIVE_INFINITY): Promise<number> {
  let total = 0;
  const stack = [dir];
  while (stack.length > 0 && total <= limit) {
    const d = stack.pop() as string;
    let entries;
    try {
      entries = await readdir(d, { withFileTypes: true });
    } catch {
      continue; // Removed while we looked: nothing to count.
    }
    for (const e of entries) {
      const p = join(d, e.name);
      if (e.isDirectory()) stack.push(p);
      else {
        try {
          total += (await lstat(p)).size;
        } catch {
          // Removed while we looked.
        }
      }
    }
  }
  return total;
}

export class DockerRunner implements ContainerRunner {
  readonly #docker: string;
  readonly #maxDiskBytes: number;

  constructor(docker = "docker", maxDiskBytes = MAX_JOB_DISK_BYTES) {
    this.#docker = docker;
    this.#maxDiskBytes = maxDiskBytes;
  }

  /**
   * One `docker run` under a deadline and the disk limit. Returns the exit code, or null when
   * the deadline killed it.
   */
  async #guarded(
    args: readonly string[],
    name: string,
    timeoutMs: number,
    dirs: readonly string[],
  ): Promise<number | null> {
    // An object, not a local boolean: the timer callback sets it after `exec` has started.
    const state = { timedOut: false, tooLarge: false };
    const timer = setTimeout(() => {
      state.timedOut = true;
      void exec(this.#docker, ["kill", name]).catch(() => undefined);
    }, timeoutMs);
    let measuring = false;
    const disk = setInterval(() => {
      if (measuring || state.tooLarge) return;
      measuring = true;
      void (async () => {
        let used = 0;
        for (const dir of dirs) used += await diskUsage(dir, this.#maxDiskBytes);
        if (used > this.#maxDiskBytes) {
          state.tooLarge = true;
          await exec(this.#docker, ["kill", name]).catch(() => undefined);
        }
      })().finally(() => {
        measuring = false;
      });
    }, DISK_POLL_MS);
    try {
      const code = await exec(this.#docker, args);
      if (state.tooLarge) {
        throw new Error(`the job wrote more than ${this.#maxDiskBytes} bytes to /work and /out`);
      }
      return state.timedOut ? null : code;
    } finally {
      clearTimeout(timer);
      clearInterval(disk);
    }
  }

  async run(spec: ReexecSpec, workDir: string, outDir: string): Promise<RunStatus> {
    if ((await exec(this.#docker, ["pull", "-q", spec.container_digest], PULL_TIMEOUT_MS)) !== 0) {
      throw new Error(`docker pull ${spec.container_digest} failed`);
    }
    const dirs = [outDir, workDir];
    if (spec.install !== undefined) {
      const name = `arl-install-${randomBytes(8).toString("hex")}`;
      const args = dockerInstallArgs(spec, workDir, name);
      const code = await this.#guarded(args, name, INSTALL_TIMEOUT_MS, dirs);
      // Without its dependencies the job cannot pass: the run ends here, as a failed one.
      if (code !== 0)
        return { exitCode: code === null ? null : INSTALL_FAILED, timedOut: code === null };
    }
    const name = `arl-verify-${randomBytes(8).toString("hex")}`;
    const args = dockerRunArgs(spec, workDir, outDir, name);
    const code = await this.#guarded(args, name, spec.limits.seconds * 1000, dirs);
    return { exitCode: code, timedOut: code === null };
  }
}
