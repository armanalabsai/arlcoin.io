// Keeps the npm package `arl-protocol-mcp` and the hosted server at arlcoin.io/mcp in step.
//
// The comparison is on tool names, because that is what an agent sees: a tool reachable on one
// side and not on the other is the failure this file exists to catch. It compares the tools a
// source actually serves, so `published` is the package npx downloads, not the source in this
// repository: a release that never happened passes a source-to-hosted check while npx keeps
// serving the older list.
//
// A source that is allowed to lack a tool says so in tool-parity-allowlist.json, one entry with
// one reason. An entry that no longer applies is itself a problem, so the allowlist cannot
// quietly become the place a real gap hides.

/** Where a tool list comes from: this repository, or the package published to npm. */
export type ParitySource = "local" | "published";

export const PARITY_SOURCES: readonly ParitySource[] = ["local", "published"];

/** One tool a source may serve less of, and why. */
export interface AllowlistEntry {
  readonly tool: string;
  /** The sources allowed to lack this tool. */
  readonly absentFrom: readonly ParitySource[];
  /** One line: why the tool is missing there, and when the entry goes away. */
  readonly reason: string;
}

export type ParityProblemKind = "missing" | "unexpected" | "stale-allowlist";

export interface ParityProblem {
  readonly kind: ParityProblemKind;
  readonly tool: string;
}

export interface ParityInput {
  readonly source: ParitySource;
  /** The tool names the source serves. */
  readonly served: readonly string[];
  /** The tool names the hosted server returned for tools/list. */
  readonly hosted: readonly string[];
  readonly allowlist: readonly AllowlistEntry[];
}

export interface ParityResult {
  readonly source: ParitySource;
  readonly servedCount: number;
  readonly hostedCount: number;
  /** Allowlist entries that applied: the source lacks the tool and is allowed to. */
  readonly allowlisted: readonly string[];
  readonly problems: readonly ParityProblem[];
}

export interface ParityLabels {
  /** How the source is named in the report, for example `published (arl-protocol-mcp@0.2.5)`. */
  readonly source: string;
  /** How the hosted server is named in the report, for example `https://arlcoin.io/mcp`. */
  readonly hosted: string;
}

/**
 * Compares one source's tool list with the hosted server's, and reports every difference that is
 * not covered by an allowlist entry. The result is sorted, so the same input always prints the
 * same report.
 */
export function compareToolLists(input: ParityInput): ParityResult {
  const served = new Set(input.served);
  const hosted = new Set(input.hosted);
  const allowedHere = input.allowlist
    .filter((entry) => entry.absentFrom.includes(input.source))
    .map((entry) => entry.tool);
  const allowed = new Set(allowedHere);
  const problems: ParityProblem[] = [];

  // A tool the hosted server serves and this source does not.
  for (const tool of hosted) {
    if (!served.has(tool) && !allowed.has(tool)) problems.push({ kind: "missing", tool });
  }
  // A tool this source serves and the hosted server does not: the hosted server is behind, or
  // the source carries a tool that was never deployed.
  for (const tool of served) {
    if (!hosted.has(tool)) problems.push({ kind: "unexpected", tool });
  }
  // An allowlist entry that no longer applies: the source serves the tool again, so the entry
  // has to go or it would cover the next gap for the same tool.
  for (const tool of allowed) {
    if (served.has(tool)) problems.push({ kind: "stale-allowlist", tool });
  }

  problems.sort((a, b) => a.tool.localeCompare(b.tool) || a.kind.localeCompare(b.kind));

  const allowlisted = allowedHere
    .filter((tool) => hosted.has(tool) && !served.has(tool))
    .sort((a, b) => a.localeCompare(b));

  return {
    source: input.source,
    servedCount: input.served.length,
    hostedCount: input.hosted.length,
    allowlisted,
    problems,
  };
}

const PROBLEM_HEADING: Record<ParityProblemKind, string> = {
  missing: "served by the hosted server, missing from this source",
  unexpected: "served by this source, missing from the hosted server",
  "stale-allowlist": "allowlisted but no longer missing, so the entry has to be removed",
};

const PROBLEM_ADVICE: Record<ParityProblemKind, string> = {
  missing: "publish the package, or add an allowlist entry with a reason",
  unexpected: "deploy the hosted server, or remove the tool from the source",
  "stale-allowlist": "delete the entry from tool-parity-allowlist.json",
};

/**
 * The report a failing check prints. It names every tool that differs and what to do about it,
 * so the message alone is enough to act on.
 */
export function formatParityResult(result: ParityResult, labels: ParityLabels): string {
  const lines: string[] = [];
  lines.push(`MCP tool parity: ${labels.source} against ${labels.hosted}`);
  lines.push(
    `${labels.source} serves ${result.servedCount} tools, ${labels.hosted} serves ${result.hostedCount}.`,
  );
  if (result.allowlisted.length > 0) {
    lines.push(
      `${result.allowlisted.length} tool(s) allowlisted for this source: ${result.allowlisted.join(", ")}`,
    );
  }
  if (result.problems.length === 0) {
    lines.push("OK: both sides serve the same tools.");
    return lines.join("\n");
  }

  lines.push(`FAIL: ${result.problems.length} difference(s).`);
  for (const kind of ["missing", "unexpected", "stale-allowlist"] as const) {
    const tools = result.problems.filter((problem) => problem.kind === kind);
    if (tools.length === 0) continue;
    lines.push("");
    lines.push(`  ${PROBLEM_HEADING[kind]} (${tools.length}):`);
    for (const problem of tools) lines.push(`    ${problem.tool}`);
    lines.push(`  -> ${PROBLEM_ADVICE[kind]}`);
  }
  return lines.join("\n");
}

/** True when every problem of the result is a parity failure (not an infrastructure one). */
export function parityPassed(result: ParityResult): boolean {
  return result.problems.length === 0;
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

function isParitySource(value: unknown): value is ParitySource {
  return value === "local" || value === "published";
}

/**
 * Reads the allowlist. Every entry needs a tool name, at least one source it may be missing from,
 * and a one-line reason: an entry without a reason is how a gap becomes permanent.
 */
export function parseAllowlist(
  text: string,
  file = "tool-parity-allowlist.json",
): AllowlistEntry[] {
  let data: unknown;
  try {
    data = JSON.parse(text);
  } catch (error) {
    throw new Error(`${file} is not valid JSON: ${(error as Error).message}`, { cause: error });
  }
  if (!Array.isArray(data)) throw new Error(`${file} must be a JSON array of entries`);

  const entries: AllowlistEntry[] = [];
  const seen = new Set<string>();
  data.forEach((raw: unknown, index: number) => {
    const at = `${file}: entry ${index + 1}`;
    if (!isRecord(raw)) throw new Error(`${at} must be an object`);
    const { tool, absentFrom, reason } = raw;
    if (typeof tool !== "string" || !/^arl_[a-z0-9_]+$/.test(tool)) {
      throw new Error(`${at} needs "tool", a tool name such as arl_check_task`);
    }
    if (!Array.isArray(absentFrom) || absentFrom.length === 0) {
      throw new Error(`${at} (${tool}) needs "absentFrom", a non-empty list of sources`);
    }
    for (const source of absentFrom) {
      if (!isParitySource(source)) {
        throw new Error(`${at} (${tool}) names "${String(source)}"; sources are local, published`);
      }
    }
    if (typeof reason !== "string" || reason.trim().length < 10) {
      throw new Error(`${at} (${tool}) needs "reason", one line saying why it is missing`);
    }
    if (reason.includes("\n")) throw new Error(`${at} (${tool}) has a reason over one line`);
    if (seen.has(tool)) throw new Error(`${at} (${tool}) is listed twice`);
    seen.add(tool);
    entries.push({ tool, absentFrom: absentFrom as ParitySource[], reason: reason.trim() });
  });
  return entries;
}

/** The names of a tool list, in the order a report should show them. */
export function toolNames(tools: readonly { readonly name: string }[]): string[] {
  return tools.map((tool) => tool.name).sort((a, b) => a.localeCompare(b));
}
