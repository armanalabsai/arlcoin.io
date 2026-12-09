// Agent API v1 (docs/protocol/developer-experience.md, 6.2): the MCP tools over plain HTTP JSON,
// read-only and stateless. Served by the Cloudflare Pages Function functions/api/v1/[[path]].ts at
// arlcoin.io/api/v1/*. Every chain answer names the block it was read at.
//
//   GET  /api/v1/policies                 built-in arl-policy/1 documents and hashes
//   POST /api/v1/tasks/check              body: { task, policy? } -> hashes and policy verdict
//   GET  /api/v1/jobs/{ARL|USDC}/{jobId}   job, committee configuration and verdict
//   GET  /api/v1/jobs/{ARL|USDC}/{jobId}/audit every on-chain event of the job, in order
//   GET  /api/v1/jobs/{ARL|USDC}/{jobId}/audit.csv the same trail as a spreadsheet
//   GET  /api/v1/jobs/{ARL|USDC}/{jobId}/receipt the job's portable receipt and its unsigned EAS call
//   GET  /api/v1/agents/{agentId}          the agent's passport: identity and verified record
//   GET  /api/v1/agents/{agentId}/outcomes verified approvals and rejections of an agent
//   GET  /api/v1/agents/{agentId}/score    the agent's arl-reputation/1 score and its outcomes
//   GET  /api/v1/validators               who has staked, how much, and what each has done
//   GET  /api/v1/graph                    the trust graph: agents, scores and client-agent edges
//   GET  /api/v1/agents/by-wallet/{addr}  the agents a wallet stands behind on ARL (provider or owner)
//   GET  /api/v1/agents/{ethereum|bnb}/{agentId} an ERC-8004 agent on another chain and its ARL record
//   GET  /api/v1/agents/{agentId}/badge.svg the same record as an SVG badge for a README or a page
//   POST /api/v1/evidence/check           body: { evidence } -> outcome of an arl-evidence/2
//   POST /api/v1/verdicts/check           body: { signatures, requestId, specHash, deliverable } -> verdict
//   POST /api/v1/jobs/prepare             body: as arl_prepare_job -> unsigned createJob
//   POST /api/v1/jobs/prepare-funding     body: as arl_prepare_funding -> unsigned funding calls
//
// Nothing here holds a key or sends a transaction.

import { LOGO_DATA_URI } from "./logo.ts";
import { toJson, type Tool } from "./server.ts";

/** Largest request body accepted, in bytes. */
export const MAX_BODY_BYTES = 64 * 1024;

const HEADERS = {
  "content-type": "application/json; charset=utf-8",
  "access-control-allow-origin": "*",
  "x-content-type-options": "nosniff",
};

function json(status: number, body: unknown, cache = "no-store"): Response {
  return new Response(`${toJson(body)}\n`, {
    status,
    headers: { ...HEADERS, "cache-control": cache },
  });
}

const BADGE = /^\/api\/v1\/agents\/([0-9]{1,78})\/badge\.svg$/;

/** Text width in a badge, close enough for 11px Verdana without measuring glyphs. */
const width = (text: string) => Math.round(text.length * 6.6) + 12;

/** Room on the left of a badge for the logo. */
const LOGO_ROOM = 20;

/** Dollar green, the accent of every badge, and the bright tone used for the glow. */
const ACCENT = "#85bb65";
const ACCENT_BRIGHT = "#b6e89a";

/** The neon tone of each outcome colour on the dark badge. */
const NEON: Record<string, string> = {
  "#15803d": ACCENT_BRIGHT,
  "#b91c1c": "#ff6b6b",
  "#6b7280": "#9ca3af",
};

/**
 * A dark, two-part SVG badge: the ARL logo inside a dollar-green glow that breathes, the label,
 * and what the chain records in the tone of its outcome, with a light that travels along the
 * lower edge. Both texts are built here from numbers only, so nothing a caller sends reaches the
 * SVG.
 */
export function badgeSvg(right: string, color: string, left = "ARL verified"): string {
  const lw = width(left) + LOGO_ROOM;
  const rw = width(right);
  const w = lw + rw;
  const tone = NEON[color] ?? "#9ca3af";
  return (
    `<svg xmlns="http://www.w3.org/2000/svg" width="${String(w)}" height="20" role="img" aria-label="${left}: ${right}">` +
    `<title>${left}: ${right}</title>` +
    `<defs><radialGradient id="g"><stop offset="0" stop-color="${ACCENT_BRIGHT}" stop-opacity=".95"/>` +
    `<stop offset=".55" stop-color="${ACCENT}" stop-opacity=".5"/>` +
    `<stop offset="1" stop-color="${ACCENT}" stop-opacity="0"/></radialGradient>` +
    `<linearGradient id="s"><stop offset="0" stop-color="${ACCENT}" stop-opacity="0"/>` +
    `<stop offset=".5" stop-color="${ACCENT_BRIGHT}"/>` +
    `<stop offset="1" stop-color="${ACCENT}" stop-opacity="0"/></linearGradient></defs>` +
    `<clipPath id="r"><rect width="${String(w)}" height="20" rx="3"/></clipPath>` +
    `<g clip-path="url(#r)"><rect width="${String(w)}" height="20" fill="#050B1E"/>` +
    `<rect x="${String(lw)}" width="${String(rw)}" height="20" fill="${tone}" fill-opacity=".14"/>` +
    `<rect x="${String(lw)}" width="1" height="20" fill="${ACCENT}" fill-opacity=".6"/>` +
    `<circle cx="12" cy="10" r="11" fill="url(#g)">` +
    `<animate attributeName="opacity" values="0.45;1;0.45" dur="3s" repeatCount="indefinite"/></circle>` +
    `<image x="4" y="2" width="16" height="16" href="${LOGO_DATA_URI}"/>` +
    `<rect y="19" width="${String(w)}" height="1" fill="${ACCENT}" fill-opacity=".35"/>` +
    `<rect x="-40" y="19" width="40" height="1" fill="url(#s)">` +
    `<animate attributeName="x" values="-40;${String(w)}" dur="2.8s" repeatCount="indefinite"/></rect></g>` +
    `<rect x=".5" y=".5" width="${String(w - 1)}" height="19" rx="3" fill="none" stroke="${ACCENT}" stroke-opacity=".55"/>` +
    `<g text-anchor="middle" font-family="DejaVu Sans Mono,Consolas,Menlo,monospace" font-size="11">` +
    `<text x="${String(LOGO_ROOM + (lw - LOGO_ROOM) / 2)}" y="14" fill="#e5e7eb">${left}</text>` +
    `<text x="${String(lw + rw / 2)}" y="14" fill="${tone}">${right}</text></g></svg>
`
  );
}

/** The badge text for a score: counts of verified outcomes, never an estimate. */
export function badgeText(score: { outcomes: number; completed: number }): string {
  if (score.outcomes === 0) return "no verified jobs yet";
  const pct = Math.round((score.completed / score.outcomes) * 100);
  return `${String(score.outcomes)} ${score.outcomes === 1 ? "job" : "jobs"}, ${String(pct)}% approved`;
}

function svg(status: number, body: string, cache: string): Response {
  return new Response(body, {
    status,
    headers: {
      "content-type": "image/svg+xml; charset=utf-8",
      "access-control-allow-origin": "*",
      "x-content-type-options": "nosniff",
      "cache-control": cache,
    },
  });
}

async function badge(agentId: string, tools: readonly Tool[]): Promise<Response> {
  const tool = tools.find((t) => t.name === "arl_get_agent_score");
  try {
    if (!tool) throw new Error("tool missing");
    const score = (await tool.run({ agentId })) as { outcomes: unknown[]; completed: number };
    const text = badgeText({ outcomes: score.outcomes.length, completed: score.completed });
    return svg(
      200,
      badgeSvg(text, score.outcomes.length > 0 ? "#15803d" : "#6b7280"),
      "public, max-age=300",
    );
  } catch {
    return svg(502, badgeSvg("unavailable", "#6b7280"), "no-store");
  }
}

const CHECK_BADGE = /^\/api\/v1\/verifications\/(0x[0-9a-fA-F]{64})\/badge\.svg$/;

/** What a verification badge says: the outcome and, for a tests-pass claim, the short commit id. */
export function checkBadge(v: { status?: unknown; claim?: { kind?: unknown; commit?: unknown } }): {
  text: string;
  color: string;
  settled: boolean;
} {
  if (v.claim?.kind === "numbers-match" && (v.status === "approved" || v.status === "rejected")) {
    return v.status === "approved"
      ? { text: "figures match", color: "#15803d", settled: true }
      : { text: "figures differ", color: "#b91c1c", settled: true };
  }
  if (v.claim?.kind === "calc-match" && (v.status === "approved" || v.status === "rejected")) {
    return v.status === "approved"
      ? { text: "calculation holds", color: "#15803d", settled: true }
      : { text: "calculation wrong", color: "#b91c1c", settled: true };
  }
  if (v.claim?.kind === "source-match" && (v.status === "approved" || v.status === "rejected")) {
    return v.status === "approved"
      ? { text: "figures in source", color: "#15803d", settled: true }
      : { text: "figures not in source", color: "#b91c1c", settled: true };
  }
  if (v.claim?.kind === "code-runs" && (v.status === "approved" || v.status === "rejected")) {
    return v.status === "approved"
      ? { text: "code runs", color: "#15803d", settled: true }
      : { text: "code fails", color: "#b91c1c", settled: true };
  }
  const commit = v.claim?.commit;
  const at =
    typeof commit === "string" && /^[0-9a-f]{40}$/.test(commit) ? ` @ ${commit.slice(0, 7)}` : "";
  if (v.status === "approved") return { text: `tests pass${at}`, color: "#15803d", settled: true };
  if (v.status === "rejected") return { text: `tests fail${at}`, color: "#b91c1c", settled: true };
  if (v.status === "pending") return { text: "checking", color: "#6b7280", settled: false };
  return { text: "no result", color: "#6b7280", settled: false };
}

/** GET /verifications/{requestId}/badge.svg: the outcome of one check, for a README or a page. */
async function verificationBadge(requestId: string, tools: readonly Tool[]): Promise<Response> {
  const tool = tools.find((t) => t.name === "arl_get_verification");
  try {
    if (!tool) throw new Error("tool missing");
    const b = checkBadge((await tool.run({ requestId })) as Parameters<typeof checkBadge>[0]);
    return svg(
      200,
      badgeSvg(b.text, b.color, "ARL check"),
      b.settled ? "public, max-age=300" : "public, max-age=30",
    );
  } catch {
    return svg(502, badgeSvg("unavailable", "#6b7280", "ARL check"), "no-store");
  }
}

const AUDIT_CSV = /^\/api\/v1\/jobs\/(ARL|USDC)\/([0-9]{1,78})\/audit\.csv$/;

/** One CSV cell: quoted, and never starting with a character a spreadsheet reads as a formula. */
export function csvCell(value: unknown): string {
  const raw = typeof value === "string" ? value : JSON.stringify(value ?? "");
  const safe = /^[=+\-@\t\r]/.test(raw) ? `'${raw}` : raw;
  return `"${safe.replace(/"/g, '""')}"`;
}

/** The audit trail of a job as a spreadsheet: one row per on-chain event, oldest first. */
export function auditToCsv(audit: {
  entries: {
    at: number;
    step: string;
    event: string;
    contract: string;
    actor?: string;
    block: unknown;
    transaction: string;
    detail: unknown;
  }[];
}): string {
  const rows = [
    ["time_utc", "step", "event", "contract", "actor", "block", "transaction", "detail"],
    ...audit.entries.map((e) => [
      new Date(e.at * 1000).toISOString(),
      e.step,
      e.event,
      e.contract,
      e.actor ?? "",
      String(e.block),
      e.transaction,
      toJson(e.detail).replace(/\s+/g, " "),
    ]),
  ];
  return `${rows.map((r) => r.map(csvCell).join(",")).join("\r\n")}\r\n`;
}

async function auditCsv(token: string, jobId: string, tools: readonly Tool[]): Promise<Response> {
  const tool = tools.find((t) => t.name === "arl_get_job_audit");
  try {
    if (!tool) throw new Error("tool missing");
    const audit = (await tool.run({ token, jobId })) as Parameters<typeof auditToCsv>[0];
    return new Response(auditToCsv(audit), {
      status: 200,
      headers: {
        "content-type": "text/csv; charset=utf-8",
        "content-disposition": `attachment; filename="arl-job-${token}-${jobId}-audit.csv"`,
        "access-control-allow-origin": "*",
        "x-content-type-options": "nosniff",
        "cache-control": "public, max-age=60",
      },
    });
  } catch {
    return json(502, { error: "chain read failed, try again" });
  }
}

/** The log provider's own message while a scan catches up (packages/mcp/src/cachedLogs.ts). */
const CATCHING_UP = /log scan is catching up/;

const ROUTES: { method: "GET" | "POST"; path: RegExp; tool: string }[] = [
  { method: "GET", path: /^\/api\/v1\/policies$/, tool: "arl_list_policies" },
  { method: "POST", path: /^\/api\/v1\/tasks\/check$/, tool: "arl_check_task" },
  { method: "GET", path: /^\/api\/v1\/jobs\/(ARL|USDC)\/([0-9]{1,78})$/, tool: "arl_get_job" },
  {
    method: "GET",
    path: /^\/api\/v1\/jobs\/(ARL|USDC)\/([0-9]{1,78})\/audit$/,
    tool: "arl_get_job_audit",
  },
  {
    method: "GET",
    path: /^\/api\/v1\/jobs\/(ARL|USDC)\/([0-9]{1,78})\/receipt$/,
    tool: "arl_get_job_receipt",
  },
  { method: "GET", path: /^\/api\/v1\/agents\/([0-9]{1,78})$/, tool: "arl_get_agent" },
  {
    method: "GET",
    path: /^\/api\/v1\/agents\/([0-9]{1,78})\/outcomes$/,
    tool: "arl_get_agent_outcomes",
  },
  {
    method: "GET",
    path: /^\/api\/v1\/agents\/([0-9]{1,78})\/score$/,
    tool: "arl_get_agent_score",
  },
  { method: "GET", path: /^\/api\/v1\/graph$/, tool: "arl_get_trust_graph" },
  {
    method: "GET",
    path: /^\/api\/v1\/agents\/by-wallet\/(0x[0-9a-fA-F]{40})$/,
    tool: "arl_get_agents_by_wallet",
  },
  {
    method: "GET",
    path: /^\/api\/v1\/agents\/(ethereum|bnb)\/([0-9]{1,78})$/,
    tool: "arl_get_agent_elsewhere",
  },
  { method: "GET", path: /^\/api\/v1\/validators$/, tool: "arl_list_validators" },
  { method: "POST", path: /^\/api\/v1\/evidence\/check$/, tool: "arl_check_evidence" },
  { method: "POST", path: /^\/api\/v1\/verdicts\/check$/, tool: "arl_check_verdict" },
  { method: "POST", path: /^\/api\/v1\/jobs\/prepare$/, tool: "arl_prepare_job" },
  { method: "POST", path: /^\/api\/v1\/jobs\/prepare-funding$/, tool: "arl_prepare_funding" },
  { method: "POST", path: /^\/api\/v1\/verifications$/, tool: "arl_request_verification" },
  {
    method: "POST",
    path: /^\/api\/v1\/verifications\/numbers$/,
    tool: "arl_request_numbers_check",
  },
  {
    method: "POST",
    path: /^\/api\/v1\/verifications\/calc$/,
    tool: "arl_request_calc_check",
  },
  {
    method: "POST",
    path: /^\/api\/v1\/verifications\/source$/,
    tool: "arl_request_source_check",
  },
  {
    method: "POST",
    path: /^\/api\/v1\/verifications\/code$/,
    tool: "arl_request_code_check",
  },
  {
    method: "GET",
    path: /^\/api\/v1\/verifications\/(0x[0-9a-fA-F]{64})$/,
    tool: "arl_get_verification",
  },
];

async function body(request: Request): Promise<Record<string, unknown>> {
  const text = await request.text();
  if (new TextEncoder().encode(text).length > MAX_BODY_BYTES)
    throw new HttpError(413, "body too large");
  let v: unknown;
  try {
    v = JSON.parse(text) as unknown;
  } catch {
    throw new HttpError(400, "body is not JSON");
  }
  if (typeof v !== "object" || v === null || Array.isArray(v)) {
    throw new HttpError(400, "body must be a JSON object");
  }
  return v as Record<string, unknown>;
}

class HttpError extends Error {
  readonly status: number;
  constructor(status: number, message: string) {
    super(message);
    this.status = status;
  }
}

/** Answers one request with the given tools (arlTools). */
export async function handleHttp(request: Request, tools: readonly Tool[]): Promise<Response> {
  const { pathname } = new URL(request.url);
  if (request.method === "OPTIONS") {
    return new Response(null, {
      status: 204,
      headers: {
        "access-control-allow-origin": "*",
        "access-control-allow-methods": "GET, POST, OPTIONS",
        "access-control-allow-headers": "content-type",
        "access-control-max-age": "86400",
      },
    });
  }
  const badgeMatch = BADGE.exec(pathname);
  if (badgeMatch) {
    if (request.method !== "GET") return json(405, { error: "use GET" });
    return badge(badgeMatch[1] as string, tools);
  }
  const checkMatch = CHECK_BADGE.exec(pathname);
  if (checkMatch) {
    if (request.method !== "GET") return json(405, { error: "use GET" });
    return verificationBadge(checkMatch[1] as string, tools);
  }
  const csvMatch = AUDIT_CSV.exec(pathname);
  if (csvMatch) {
    if (request.method !== "GET") return json(405, { error: "use GET" });
    return auditCsv(csvMatch[1] as string, csvMatch[2] as string, tools);
  }
  const matches = ROUTES.filter((r) => r.path.test(pathname));
  if (matches.length === 0)
    return json(404, { error: "not found", docs: "https://arlcoin.io/build" });
  const route = matches.find((r) => r.method === request.method);
  if (!route) return json(405, { error: `use ${matches.map((r) => r.method).join(" or ")}` });
  const tool = tools.find((t) => t.name === route.tool);
  if (!tool) return json(500, { error: "tool missing" });
  try {
    let args: Record<string, unknown>;
    if (route.method === "GET") {
      const m = route.path.exec(pathname);
      args =
        (route.tool === "arl_get_job" ||
          route.tool === "arl_get_job_audit" ||
          route.tool === "arl_get_job_receipt") &&
        m
          ? { token: m[1], jobId: m[2] }
          : (route.tool === "arl_get_agent" ||
                route.tool === "arl_get_agent_outcomes" ||
                route.tool === "arl_get_agent_score") &&
              m
            ? { agentId: m[1] }
            : route.tool === "arl_get_agent_elsewhere" && m
              ? { chain: m[1], agentId: m[2] }
              : route.tool === "arl_get_agents_by_wallet" && m
                ? { wallet: m[1] }
                : route.tool === "arl_get_verification" && m
                  ? { requestId: m[1] }
                  : {};
    } else {
      args = await body(request);
    }
    const out = await tool.run(args);
    // Policies never change within a release; chain reads are fresh for a short while only.
    const cache =
      route.tool === "arl_list_policies"
        ? "public, max-age=3600"
        : route.tool === "arl_get_job" || route.tool === "arl_get_agent_outcomes"
          ? "public, max-age=10"
          : route.tool === "arl_get_agent" ||
              route.tool === "arl_get_agent_score" ||
              route.tool === "arl_get_trust_graph" ||
              route.tool === "arl_list_validators" ||
              route.tool === "arl_get_job_audit" ||
              route.tool === "arl_get_job_receipt"
            ? "public, max-age=60"
            : "no-store";
    return json(200, out, cache);
  } catch (e) {
    if (e instanceof HttpError) return json(e.status, { error: e.message });
    const name = e instanceof Error ? e.name : "Error";
    const message = e instanceof Error ? e.message : String(e);
    // Validation errors are the caller's to fix; anything else (an RPC failing) is ours.
    const client =
      /^(TaskError|PolicyError|ProofError|EvidenceError|ToolInputError|CanonicalError)$/.test(name);
    if (client) return json(400, { error: `${name}: ${message}` });
    // A history scan that is still being stored: the next request goes on from where this one
    // stopped, so the caller is told to ask again rather than that something broke.
    if (CATCHING_UP.test(message)) {
      const res = json(503, { error: "the history is being read, ask again in a few seconds" });
      res.headers.set("retry-after", "5");
      return res;
    }
    return json(502, { error: "chain read failed, try again" });
  }
}
