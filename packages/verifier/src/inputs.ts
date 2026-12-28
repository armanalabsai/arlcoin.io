// Materializes a spec's inputs into a fresh work directory, checking every byte against the
// spec: a file must match its SHA-256, a git checkout must be exactly the named commit. The
// `.git` directory is removed afterwards, so the workspace is a function of the commit's tree.

import { spawn } from "node:child_process";
import { createHash, randomBytes } from "node:crypto";
import { lstat, mkdir, readdir, rm, writeFile } from "node:fs/promises";
import { isIP } from "node:net";
import { dirname, join, resolve, sep } from "node:path";

import { pinnedGet, publicAddresses } from "./net.ts";
import type { FileInput, GitInput, ReexecSpec } from "./spec.ts";

/** Largest input file accepted, in bytes. */
export const MAX_FILE_BYTES = 256 * 1024 * 1024;

export class InputError extends Error {
  override name = "InputError";
}

export interface Fetcher {
  /** The bytes at `url` (https, or ipfs through a gateway). */
  file(url: string): Promise<Buffer>;
  /** A checkout of `commit` from `url` into the empty directory `dir`. */
  git(url: string, commit: string, dir: string): Promise<void>;
}

/** `path` joined under `root`, refusing anything that resolves outside it. */
export function inside(root: string, path: string): string {
  const base = resolve(root);
  const full = resolve(base, path);
  if (full !== base && !full.startsWith(base + sep)) {
    throw new InputError(`${path} leaves its directory`);
  }
  return full;
}

/**
 * True when every existing directory between `root` and `full` is a real directory, not a
 * symlink. `inside` compares path strings and O_NOFOLLOW only guards the last component, so a
 * symlinked directory on the way (for example one a job created in its output directory, or one
 * checked out from a git input) would otherwise lead outside `root` (security report 2026-11-15).
 */
export async function noSymlinkOnPath(root: string, full: string): Promise<boolean> {
  const base = resolve(root);
  const parts = full.slice(base.length).split(sep).filter(Boolean);
  let current = base;
  for (const part of parts.slice(0, -1)) {
    current = join(current, part);
    try {
      if ((await lstat(current)).isSymbolicLink()) return false;
    } catch {
      return true; // Not there yet: nothing below it can be followed.
    }
  }
  return true;
}

/** Longest a single input download may take (security report 2026-11-20: no deadline). */
export const FETCH_TIMEOUT_MS = 120_000;
/** Longest a single git step (init, fetch, checkout) may take. */
export const GIT_TIMEOUT_MS = 300_000;

/** Most a git input may take on disk, history and checkout together. */
export const MAX_GIT_BYTES = 1024 * 1024 * 1024;

/**
 * Bytes under `dir` (no symlinks followed), stopping once past `limit`. Kept here, not in
 * docker.ts, so the input path does not depend on the runner.
 */
async function sizeOf(dir: string, limit: number): Promise<number> {
  let total = 0;
  const stack = [dir];
  while (stack.length > 0 && total <= limit) {
    const d = stack.pop() as string;
    let entries;
    try {
      entries = await readdir(d, { withFileTypes: true });
    } catch {
      continue;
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

/** A command, killed at `timeoutMs` or when `watch.dir` grows past `watch.maxBytes`. */
function run(
  cmd: string,
  args: readonly string[],
  timeoutMs = GIT_TIMEOUT_MS,
  watch?: { dir: string; maxBytes: number },
  container?: string,
): Promise<string> {
  return new Promise((resolvePromise, reject) => {
    const env: Record<string, string> = {
      PATH: process.env.PATH ?? "/usr/bin:/bin",
      GIT_TERMINAL_PROMPT: "0",
    };
    // The Docker CLI finds its engine through these; nothing else of the environment is passed on.
    if (container !== undefined) {
      for (const k of DOCKER_ENV) {
        const v = process.env[k];
        if (v !== undefined) env[k] = v;
      }
    }
    const child = spawn(cmd, [...args], { shell: false, stdio: ["ignore", "pipe", "pipe"], env });
    // Killing the Docker CLI leaves its container running, so the container is killed by name.
    const kill = (): void => {
      child.kill("SIGKILL");
      if (container !== undefined) {
        spawn("docker", ["kill", container], { shell: false, stdio: "ignore", env }).on(
          "error",
          () => undefined,
        );
      }
    };
    // The remote is chosen by the job's client: a stalled transfer must not hold the validator.
    let timedOut = false;
    const timer = setTimeout(() => {
      timedOut = true;
      kill();
    }, timeoutMs);
    // The repository is chosen by the job's client: its size is bounded while it downloads, not
    // after (security report 2026-11-20).
    let tooLarge = false;
    let measuring = false;
    const poll =
      watch === undefined
        ? undefined
        : setInterval(() => {
            if (measuring || tooLarge) return;
            measuring = true;
            void sizeOf(watch.dir, watch.maxBytes)
              .then((n) => {
                if (n > watch.maxBytes) {
                  tooLarge = true;
                  kill();
                }
              })
              .finally(() => {
                measuring = false;
              });
          }, 500);
    child.on("exit", () => {
      clearTimeout(timer);
      clearInterval(poll);
    });
    const out: Buffer[] = [];
    const err: Buffer[] = [];
    child.stdout.on("data", (c: Buffer) => out.push(c));
    child.stderr.on("data", (c: Buffer) => err.push(c));
    child.on("error", (e) => {
      reject(new InputError(`${cmd} could not start: ${e.message}`));
    });
    child.on("close", (code) => {
      clearTimeout(timer);
      clearInterval(poll);
      if (tooLarge)
        reject(new InputError(`${cmd} ${args[0] ?? ""} grew past ${watch?.maxBytes ?? 0} bytes`));
      else if (timedOut)
        reject(new InputError(`${cmd} ${args[0] ?? ""} took longer than ${timeoutMs} ms`));
      else if (code === 0) resolvePromise(Buffer.concat(out).toString("utf8"));
      else
        reject(
          new InputError(
            `${cmd} ${args[0] ?? ""} failed: ${Buffer.concat(err).toString("utf8").trim()}`,
          ),
        );
    });
  });
}

/**
 * The image git runs in where the host's own git cannot run (for example Windows Smart App Control
 * blocks git.exe). Pinned by digest; ARL_GIT_IMAGE names another one.
 */
export const GIT_IMAGE =
  process.env.ARL_GIT_IMAGE ??
  "alpine/git@sha256:27279f417b0d0f6267fe22468fb12ecc2dd84783e6b44a6642d1c31f61e174b7";
const DOCKER_ENV = [
  "USERPROFILE",
  "HOME",
  "SystemRoot",
  "ProgramData",
  "LOCALAPPDATA",
  "APPDATA",
  "DOCKER_HOST",
  "DOCKER_CONTEXT",
  "DOCKER_CONFIG",
] as const;

let localGit: Promise<boolean> | undefined;
/** Whether the host's git runs at all, asked once. */
function hasLocalGit(): Promise<boolean> {
  localGit ??= run("git", ["--version"], 15_000).then(
    () => true,
    () => false,
  );
  return localGit;
}

/**
 * `git <args>` in `dir`: the host's git, or the pinned image through Docker with `dir` mounted at
 * /w when the host has no usable git (or ARL_GIT_DOCKER=1 asks for it). Same commands either way.
 */
async function git(
  dir: string,
  args: readonly string[],
  timeoutMs = GIT_TIMEOUT_MS,
  watch?: { dir: string; maxBytes: number },
): Promise<string> {
  if (process.env.ARL_GIT_DOCKER !== "1" && (await hasLocalGit())) {
    return run("git", ["-C", dir, ...args], timeoutMs, watch);
  }
  const name = `arl-git-${randomBytes(8).toString("hex")}`;
  return run(
    "docker",
    [
      "run",
      "--rm",
      "--name",
      name,
      "--mount",
      `type=bind,source=${dir},target=/w`,
      GIT_IMAGE,
      "-c",
      "safe.directory=/w",
      "-C",
      "/w",
      ...args,
    ],
    timeoutMs,
    watch,
    name,
  );
}

export function ipfsGateway(): string {
  return process.env.ARL_IPFS_GATEWAY ?? "https://ipfs.io/ipfs/";
}

/** Resolves https URLs as is and `ipfs://<cid>/<path>` through the configured gateway. */
export function httpUrl(url: string): string {
  if (url.startsWith("ipfs://")) return ipfsGateway() + url.slice("ipfs://".length);
  if (url.startsWith("https://")) return url;
  throw new InputError(`unsupported URL ${url}`);
}

/** Reads a response body, failing as soon as it passes `max` bytes. */
export async function readLimited(
  body: ReadableStream<Uint8Array> | null,
  max: number,
  url = "the input",
): Promise<Buffer> {
  if (body === null) return Buffer.alloc(0);
  const reader = body.getReader();
  const chunks: Buffer[] = [];
  let total = 0;
  for (;;) {
    const { done, value } = await reader.read();
    if (done) break;
    total += value.byteLength;
    if (total > max) {
      await reader.cancel().catch(() => undefined);
      throw new InputError(`${url} is larger than ${max} bytes`);
    }
    chunks.push(Buffer.from(value));
  }
  return Buffer.concat(chunks, total);
}

/** Redirects followed for one input file. */
const MAX_REDIRECTS = 5;

export const networkFetcher: Fetcher = {
  async file(url) {
    // The URL is chosen by the job's client, so the whole download (headers and body) has a
    // deadline (security report 2026-11-20).
    // It may name any host, so only public https addresses are fetched and every redirect is
    // checked the same way before it is followed (security report 2026-12-05). The IPFS gateway
    // is the operator's own choice and is fetched as configured.
    const gateway = url.startsWith("ipfs://") ? new URL(ipfsGateway()).origin : null;
    const signal = AbortSignal.timeout(FETCH_TIMEOUT_MS);
    let current = new URL(httpUrl(url));
    let res: Response | undefined;
    for (let hop = 0; hop < MAX_REDIRECTS && !res; hop++) {
      let answer: Response;
      if (current.origin !== gateway) {
        if (current.protocol !== "https:") throw new InputError(`${current.href} is not https`);
        const address = (await publicAddresses(current.hostname))?.[0];
        if (address === undefined)
          throw new InputError(`${current.hostname} is not a public address`);
        // Connected to the address just checked, not to a second lookup (security report
        // 2026-12-19).
        answer = await pinnedGet(current, address, { signal });
      } else answer = await fetch(current, { redirect: "manual", signal });
      const next = answer.status >= 300 && answer.status < 400 && answer.headers.get("location");
      if (next) {
        await answer.body?.cancel().catch(() => undefined);
        current = new URL(next, current);
      } else res = answer;
    }
    if (!res) throw new InputError(`${url} redirects too many times`);
    if (!res.ok) throw new InputError(`GET ${url}: HTTP ${res.status}`);
    const length = Number(res.headers.get("content-length") ?? "0");
    if (length > MAX_FILE_BYTES)
      throw new InputError(`${url} is larger than ${MAX_FILE_BYTES} bytes`);
    // Counted while it streams: a server that sends no length, or a false one, is cut off at the
    // limit instead of being buffered whole first (security report 2026-11-20).
    return readLimited(res.body, MAX_FILE_BYTES, url);
  },
  async git(url, commit, dir) {
    // The repository URL is chosen by the job's client as well, so it gets the same checks as a
    // file URL before git touches it: https only, a public host, no redirects, and the address that
    // was checked is the one git connects to (security report 2026-12-10).
    let parsed: URL;
    try {
      parsed = new URL(url);
    } catch {
      throw new InputError(`unsupported git URL ${url}`);
    }
    if (parsed.protocol !== "https:") throw new InputError(`${url} is not https`);
    const address = (await publicAddresses(parsed.hostname))?.[0];
    if (address === undefined) throw new InputError(`${parsed.hostname} is not a public address`);
    const host = parsed.hostname.replace(/^\[|\]$/g, "");
    const port = parsed.port === "" ? "443" : parsed.port;
    const pin = isIP(host)
      ? []
      : [
          "-c",
          `http.curloptResolve=${host}:${port}:${address.includes(":") ? `[${address}]` : address}`,
        ];
    await gitCheckout(url, commit, dir, [
      "-c",
      "http.followRedirects=false",
      "-c",
      "protocol.allow=never",
      "-c",
      "protocol.https.allow=always",
      ...pin,
    ]);
  },
};

/** Names Windows keeps for devices, whatever follows the first dot (AUX, aux.txt, Nul.tar.gz). */
const RESERVED_NAME = /^(CON|PRN|AUX|NUL|COM[1-9]|LPT[1-9]|CONIN\$|CONOUT\$)$/;
/** Characters a Windows file name cannot hold, and control characters. */
// eslint-disable-next-line no-control-regex
const UNPORTABLE = /[<>:"|?*\\\u0000-\u001f\u007f]/;

/**
 * Checks the paths of a commit's tree (files and directories) before it is checked out. A commit
 * can hold paths that one file system keeps apart and another folds into one (README and readme
 * on NTFS or APFS, two Unicode forms of one name) or cannot hold at all (aux.txt, a name ending
 * in a dot, a colon), so the same commit would give validators different work directories
 * (security report 2026-12-27). Such a commit is refused on every host alike.
 */
export function checkTreePaths(paths: readonly string[]): void {
  const seen = new Map<string, string>();
  for (const path of paths) {
    for (const name of path.split("/")) {
      if (name === "" || UNPORTABLE.test(name) || /[. ]$/.test(name)) {
        throw new InputError(`${JSON.stringify(path)} cannot be written on every file system`);
      }
      if (RESERVED_NAME.test((name.split(".")[0] ?? "").trimEnd().toUpperCase())) {
        throw new InputError(`${JSON.stringify(path)}: ${name} is a reserved name on Windows`);
      }
    }
    const key = path.normalize("NFC").toLowerCase().normalize("NFC");
    const other = seen.get(key);
    if (other !== undefined && other !== path) {
      throw new InputError(
        `the commit has paths that differ only by case or Unicode form: ${other} and ${path}`,
      );
    }
    seen.set(key, path);
  }
}

/**
 * Fetches `commit` from `url` into `dir` and checks it out, with no URL checks of its own: the
 * network fetcher checks the URL first, and tests call this with a local repository.
 */
export async function gitCheckout(
  url: string,
  commit: string,
  dir: string,
  fetchConfig: readonly string[] = [],
): Promise<void> {
  await git(dir, ["init", "-q"]);
  const watch = { dir, maxBytes: MAX_GIT_BYTES };
  await git(
    dir,
    [...fetchConfig, "fetch", "-q", "--depth", "1", url, commit],
    GIT_TIMEOUT_MS,
    watch,
  );
  // The tree is read before anything is written: every file and directory, NUL-separated and
  // unquoted, so a name is exactly its bytes.
  const tree = await git(dir, ["ls-tree", "-r", "-t", "-z", "--name-only", "FETCH_HEAD"]);
  checkTreePaths(tree.split("\0").filter((p) => p !== ""));
  await git(
    dir,
    // No line-ending conversion: the files must be the commit's bytes on every host.
    [
      "-c",
      "advice.detachedHead=false",
      "-c",
      "core.autocrlf=false",
      "-c",
      "core.protectNTFS=true",
      "-c",
      "core.protectHFS=true",
      "checkout",
      "-q",
      "FETCH_HEAD",
    ],
    GIT_TIMEOUT_MS,
    watch,
  );
}

export function sha256(data: Buffer): string {
  return createHash("sha256").update(data).digest("hex");
}

async function materializeFile(input: FileInput, target: string, fetcher: Fetcher): Promise<void> {
  const data = await fetcher.file(input.url);
  const got = sha256(data);
  if (got !== input.sha256) throw new InputError(`${input.path}: sha256 ${got} != ${input.sha256}`);
  await mkdir(dirname(target), { recursive: true });
  // Created, never replaced: the work directory starts empty and input paths do not overlap, so
  // nothing stands here. If something does (a symlink from a checkout), the write is refused and
  // not followed (security report 2026-12-27).
  try {
    await writeFile(target, data, { mode: 0o644, flag: "wx" });
  } catch (e) {
    if ((e as NodeJS.ErrnoException).code === "EEXIST") {
      throw new InputError(`${input.path}: something already stands at this path`);
    }
    throw e;
  }
}

async function materializeGit(input: GitInput, target: string, fetcher: Fetcher): Promise<void> {
  await mkdir(target, { recursive: true });
  await fetcher.git(input.url, input.commit, target);
  const head = (await git(target, ["rev-parse", "HEAD"])).trim();
  if (head !== input.commit) throw new InputError(`${input.path}: HEAD ${head} != ${input.commit}`);
  await rm(join(target, ".git"), { recursive: true, force: true });
}

/** Writes every input of `spec` under `workDir` (which must be empty), stopping once `signal` aborts. */
export async function materialize(
  spec: ReexecSpec,
  workDir: string,
  fetcher: Fetcher,
  signal?: AbortSignal,
): Promise<void> {
  for (const input of spec.inputs) {
    // Each fetch has its own deadline, but they add up: the job's deadline stops the rest
    // (security report 2026-11-20, a spec with many slow inputs).
    signal?.throwIfAborted();
    const target = inside(workDir, input.path);
    if (!(await noSymlinkOnPath(workDir, target))) {
      throw new InputError(`${input.path} goes through a symlinked directory`);
    }
    if (input.kind === "file") await materializeFile(input, target, fetcher);
    else await materializeGit(input, target, fetcher);
  }
}
