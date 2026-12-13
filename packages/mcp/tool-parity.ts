// The MCP tool parity check: the tools `npx arl-protocol-mcp` serves and the tools the hosted
// server at arlcoin.io/mcp serves must be the same list, and this is what proves it.
//
//   node packages/mcp/tool-parity.ts                     local source and published package
//   node packages/mcp/tool-parity.ts --source=published  only the package npx downloads
//   node packages/mcp/tool-parity.ts --hosted=<url>      another hosted server
//
// `published` is the package on npm, not the source in this repository: the gap this check was
// written for was a release that never happened, and the source alone cannot show it.
//
// Tools a source may lack are read from tool-parity-allowlist.json, one reason each. Exit codes:
// 0 the lists match, 1 they differ, 2 the check could not run (network, npm, a bad allowlist).

import { execFile, spawn } from "node:child_process";
import { readFileSync } from "node:fs";
import { createInterface } from "node:readline";
import process from "node:process";
import { fileURLToPath } from "node:url";

import {
  compareToolLists,
  formatParityResult,
  parityPassed,
  parseAllowlist,
  toolNames,
  type AllowlistEntry,
  type ParityResult,
  type ParitySource,
} from "./src/toolParity.ts";
import { arlTools, type ChainReader } from "./src/tools.ts";

const PACKAGE = "arl-protocol-mcp";
const DEFAULT_HOSTED = "https://arlcoin.io/mcp";
const DEFAULT_ALLOWLIST = fileURLToPath(new URL("./tool-parity-allowlist.json", import.meta.url));
const DEFAULT_TIMEOUT_MS = 90_000;

/** The tools are only listed here, never called, so any read of the chain is a bug. */
const CHAIN_IS_NOT_READ: ChainReader = {
  getChainId: () => Promise.reject(new Error("tool parity lists tools and never reads the chain")),
  getBlock: () => Promise.reject(new Error("tool parity lists tools and never reads the chain")),
  readContract: () =>
    Promise.reject(new Error("tool parity lists tools and never reads the chain")),
};

interface Options {
  readonly sources: readonly ParitySource[];
  readonly hosted: string;
  readonly allowlistPath: string;
  readonly timeoutMs: number;
  readonly publishedVersion: string | undefined;
}

function usage(): never {
  process.stderr.write(
    [
      "usage: node packages/mcp/tool-parity.ts [options]",
      "",
      "  --source=local|published|both  which tool lists to check (default: both)",
      `  --hosted=<url>                 hosted MCP server (default: ${DEFAULT_HOSTED})`,
      "  --allowlist=<path>             allowlist file (default: tool-parity-allowlist.json)",
      `  --timeout-ms=<n>               per request timeout (default: ${String(DEFAULT_TIMEOUT_MS)})`,
      "  --published-version=<version>  check this npm version instead of the latest one",
      "",
      "Exit codes: 0 the lists match, 1 they differ, 2 the check could not run.",
      "",
    ].join("\n"),
  );
  process.exit(2);
}

function parseArgs(argv: readonly string[]): Options {
  let sources: readonly ParitySource[] = ["local", "published"];
  let hosted = DEFAULT_HOSTED;
  let allowlistPath = DEFAULT_ALLOWLIST;
  let timeoutMs = DEFAULT_TIMEOUT_MS;
  let publishedVersion: string | undefined;

  for (const arg of argv) {
    if (arg === "-h" || arg === "--help") usage();
    const [flag, value = ""] = arg.split("=", 2) as [string, string?];
    if (value === "" && flag.startsWith("--")) usage();
    switch (flag) {
      case "--source":
        if (value === "both") sources = ["local", "published"];
        else if (value === "local" || value === "published") sources = [value];
        else usage();
        break;
      case "--hosted":
        hosted = value;
        break;
      case "--allowlist":
        allowlistPath = value;
        break;
      case "--timeout-ms": {
        const parsed = Number(value);
        if (!Number.isInteger(parsed) || parsed <= 0) usage();
        timeoutMs = parsed;
        break;
      }
      case "--published-version":
        publishedVersion = value;
        break;
      default:
        usage();
    }
  }
  return { sources, hosted, allowlistPath, timeoutMs, publishedVersion };
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

/** A short description of a thrown value, for a message a maintainer reads in a CI log. */
function describe(value: unknown): string {
  if (value instanceof Error) {
    const code = (value as { code?: unknown }).code;
    return typeof code === "string" ? `${value.message} [${code}]` : value.message;
  }
  return String(value);
}

/** The tool names in a tools/list result, with the shape checked rather than assumed. */
function namesFromToolsList(value: unknown, where: string): string[] {
  if (!isRecord(value) || !isRecord(value.result) || !Array.isArray(value.result.tools)) {
    const error = isRecord(value) && isRecord(value.error) ? value.error.message : undefined;
    throw new Error(
      `${where} did not answer tools/list${typeof error === "string" ? `: ${error}` : ""}`,
    );
  }
  return toolNames(
    value.result.tools.map((tool: unknown) => {
      if (!isRecord(tool) || typeof tool.name !== "string") {
        throw new Error(`${where} returned a tool without a name`);
      }
      return { name: tool.name };
    }),
  );
}

async function withRetries<T>(what: string, attempts: number, run: () => Promise<T>): Promise<T> {
  let last: unknown;
  for (let attempt = 1; attempt <= attempts; attempt += 1) {
    try {
      return await run();
    } catch (error) {
      last = error;
      if (attempt < attempts) {
        await new Promise((resolve) => setTimeout(resolve, attempt * 2_000));
      }
    }
  }
  throw new Error(
    `${what} failed after ${String(attempts)} attempts: ${last instanceof Error ? last.message : String(last)}`,
  );
}

/** The tool list the hosted server returns, over streamable HTTP, without keeping a session. */
async function hostedToolNames(url: string, timeoutMs: number): Promise<string[]> {
  const call = async (body: unknown): Promise<unknown> => {
    let response: Response;
    try {
      response = await fetch(url, {
        method: "POST",
        headers: {
          "content-type": "application/json",
          accept: "application/json, text/event-stream",
        },
        body: JSON.stringify(body),
        signal: AbortSignal.timeout(timeoutMs),
      });
    } catch (error) {
      // A refused connection, a DNS failure and a timeout all surface as "fetch failed"; the
      // cause is what tells them apart, and a CI log without it is a support ticket.
      const cause = (error as { cause?: unknown }).cause;
      throw new Error(
        `cannot reach ${url}: ${describe(error)}${cause === undefined ? "" : ` (${describe(cause)})`}`,
        { cause: error },
      );
    }
    if (!response.ok) throw new Error(`${url} answered HTTP ${String(response.status)}`);
    const text = await response.text();
    try {
      return JSON.parse(text) as unknown;
    } catch {
      // A streamable HTTP server may answer with server-sent events; the data lines are the
      // JSON-RPC messages.
      for (const line of text.split("\n")) {
        if (!line.startsWith("data:")) continue;
        try {
          return JSON.parse(line.slice(5).trim()) as unknown;
        } catch {
          continue;
        }
      }
      throw new Error(`${url} answered with neither JSON nor a data line`);
    }
  };

  await call({
    jsonrpc: "2.0",
    id: 1,
    method: "initialize",
    params: {
      protocolVersion: "2025-06-18",
      capabilities: {},
      clientInfo: { name: "arl-mcp-parity", version: "1.0.0" },
    },
  });
  return namesFromToolsList(
    await call({ jsonrpc: "2.0", id: 2, method: "tools/list", params: {} }),
    url,
  );
}

/** The tool list this repository builds. */
function localToolNames(): string[] {
  return toolNames(arlTools({ chain: CHAIN_IS_NOT_READ }));
}

function run(command: string, args: readonly string[], timeoutMs: number): Promise<string> {
  return new Promise((resolve, reject) => {
    execFile(command, args, { timeout: timeoutMs, encoding: "utf8" }, (error, stdout) => {
      if (error) reject(new Error(`${command} ${args.join(" ")} failed: ${error.message}`));
      else resolve(stdout);
    });
  });
}

/** The version of the package npx would download. */
async function latestPublishedVersion(timeoutMs: number): Promise<string> {
  const out = await run("npm", ["view", PACKAGE, "version"], timeoutMs);
  const version = out.trim();
  if (!/^\d+\.\d+\.\d+/.test(version)) {
    throw new Error(`npm view ${PACKAGE} version answered "${version}"`);
  }
  return version;
}

/**
 * The tool list the published package serves: it is started the way an agent starts it and asked
 * for tools/list over stdio, so a package that downloads but does not answer fails here too.
 */
async function publishedToolNames(version: string, timeoutMs: number): Promise<string[]> {
  const command = `npx -y ${PACKAGE}@${version}`;
  const child = spawn("npx", ["-y", `${PACKAGE}@${version}`], {
    stdio: ["pipe", "pipe", "pipe"],
  });
  let stderr = "";
  child.stderr.on("data", (chunk: Buffer) => {
    stderr += chunk.toString("utf8");
  });
  const lines = createInterface({ input: child.stdout });
  const reader = lines[Symbol.asyncIterator]();
  const send = (message: unknown): void => {
    child.stdin.write(`${JSON.stringify(message)}\n`);
  };
  const answer = async (id: number): Promise<unknown> => {
    for (;;) {
      const step = await reader.next();
      if (step.done) {
        throw new Error(
          `${command} exited before answering request ${String(id)}: ${stderr.trim()}`,
        );
      }
      let parsed: unknown;
      try {
        parsed = JSON.parse(step.value) as unknown;
      } catch {
        continue;
      }
      if (isRecord(parsed) && parsed.id === id) return parsed;
    }
  };

  const exchange = async (): Promise<unknown> => {
    send({
      jsonrpc: "2.0",
      id: 1,
      method: "initialize",
      params: {
        protocolVersion: "2025-06-18",
        capabilities: {},
        clientInfo: { name: "arl-mcp-parity", version: "1.0.0" },
      },
    });
    await answer(1);
    send({ jsonrpc: "2.0", method: "notifications/initialized" });
    send({ jsonrpc: "2.0", id: 2, method: "tools/list", params: {} });
    return await answer(2);
  };

  const expired = new Promise<never>((_, reject) => {
    setTimeout(() => {
      reject(new Error(`${command} did not answer tools/list within ${String(timeoutMs)} ms`));
    }, timeoutMs).unref();
  });

  try {
    return namesFromToolsList(await Promise.race([exchange(), expired]), command);
  } finally {
    lines.close();
    child.kill("SIGTERM");
  }
}

async function runCheck(argv: readonly string[]): Promise<number> {
  const options = parseArgs(argv);
  const allowlist: AllowlistEntry[] = parseAllowlist(
    readFileSync(options.allowlistPath, "utf8"),
    options.allowlistPath,
  );

  const hosted = await withRetries("reading the hosted tool list", 3, () =>
    hostedToolNames(options.hosted, options.timeoutMs),
  );

  const passed: boolean[] = [];
  const report = (result: ParityResult, source: string): void => {
    process.stdout.write(`${formatParityResult(result, { source, hosted: options.hosted })}\n\n`);
    passed.push(parityPassed(result));
  };

  for (const source of options.sources) {
    if (source === "local") {
      const served = localToolNames();
      report(
        compareToolLists({ source, served, hosted, allowlist }),
        "local source (packages/mcp)",
      );
      continue;
    }
    const version =
      options.publishedVersion ??
      (await withRetries("reading the published version", 3, () =>
        latestPublishedVersion(options.timeoutMs),
      ));
    const served = await withRetries(`reading ${PACKAGE}@${version}`, 2, () =>
      publishedToolNames(version, options.timeoutMs),
    );
    report(
      compareToolLists({ source, served, hosted, allowlist }),
      `published (${PACKAGE}@${version})`,
    );
  }
  return passed.every((ok) => ok) ? 0 : 1;
}

try {
  process.exitCode = await runCheck(process.argv.slice(2));
} catch (error) {
  process.stderr.write(
    `MCP tool parity could not run: ${error instanceof Error ? error.message : String(error)}\n`,
  );
  process.exitCode = 2;
}
