// A claim about a piece of code: "this program runs" and, when given, "and prints this". It is for
// a script an AI assistant wrote and said works, and for the output it said the script gives. The
// code travels inside the spec itself, so validators need no input file: they run it in its pinned
// image (Python or Node) without network, inside a fixed wrapper that compares what it printed, and
// sign what they got. Like a calc-match claim (calc.ts), a run that holds writes one fixed line,
// so the expected result is known in advance.

import type { Hex } from "viem";

import { PYTHON_IMAGE } from "./claim.ts";
import { NODE_IMAGE, VERIFIER_DIGEST } from "./make.ts";
import { RESULT_VERSION, resultHash } from "./result.ts";
import { SpecError, parseSpec, specHash, type ReexecSpec } from "./spec.ts";

export const CODE_LANGUAGES = ["python", "node"] as const;
export type CodeLanguage = (typeof CODE_LANGUAGES)[number];

export interface CodeClaim {
  language: CodeLanguage;
  code: string;
  /** What the program prints; empty means only "it runs and exits with 0". */
  output: string;
  /**
   * When set, `output` is one line and only that line of what the program printed (counted from
   * 1, after the clean-up) is compared, so a check can say which line is wrong.
   */
  line?: number;
}

/** Longest code and output, in UTF-8 bytes: the whole request must stay under the queue's 32 KiB. */
export const MAX_CODE_LENGTH = 16_000;
export const MAX_OUTPUT_LENGTH = 4_000;
/** Seconds the program itself may run, inside the job's own limit. */
export const CODE_SECONDS = 30;
/** Highest output line a check can point at. */
export const MAX_CODE_LINE = 200;

export const CODE_OUTPUT = "result.txt";
export const CODE_TEXT = "code-runs\n";
/** SHA-256 of CODE_TEXT (checked against node:crypto in the tests). */
export const CODE_SHA256 = "8f926d185bbb3ed9ff4efaf0025d98c51334f97afd0c2f2aa55058b2f3af9aba";

/**
 * Both wrappers do the same: write the code to /tmp, run it with no input and a time limit, and
 * compare what it printed with the stated output after the same clean-up (line ends as \n, spaces
 * at line ends and blank lines at the end dropped). A crash, a non-zero exit, a timeout or other
 * output ends the run without the result file.
 */
export const PYTHON_WRAPPER = [
  "import subprocess, sys",
  "code, want, line = sys.argv[1], sys.argv[2], sys.argv[3]",
  'with open("/tmp/main.py", "w", encoding="utf-8") as f:',
  "    f.write(code)",
  "def clean(s):",
  '    return "\\n".join(l.rstrip() for l in s.replace("\\r\\n", "\\n").split("\\n")).rstrip("\\n")',
  "try:",
  `    p = subprocess.run([sys.executable, "/tmp/main.py"], stdin=subprocess.DEVNULL, capture_output=True, text=True, timeout=${String(CODE_SECONDS)}, cwd="/tmp")`,
  "except subprocess.TimeoutExpired:",
  '    sys.exit("the program did not finish in time")',
  "sys.stderr.write(p.stderr[-2000:])",
  "if p.returncode != 0:",
  '    sys.exit("the program exited with " + str(p.returncode))',
  "got = clean(p.stdout)",
  'if line != "":',
  '    rows = got.split("\\n")',
  "    n = int(line)",
  "    if n > len(rows) or rows[n - 1].strip() != want.strip():",
  '        sys.exit("line " + line + " of the output is something else")',
  'elif want != "" and got != clean(want):',
  '    sys.exit("the program printed something else")',
  `with open("/out/${CODE_OUTPUT}", "w", newline="") as f:`,
  '    f.write("code-runs\\n")',
  "",
].join("\n");

export const NODE_WRAPPER = [
  'const { spawnSync } = require("node:child_process");',
  'const fs = require("node:fs");',
  "const [code, want, line] = process.argv.slice(1);",
  'fs.writeFileSync("/tmp/main.js", code);',
  'const clean = (s) => s.replace(/\\r\\n/g, "\\n").split("\\n").map((l) => l.trimEnd()).join("\\n").replace(/\\n+$/, "");',
  `const p = spawnSync(process.execPath, ["/tmp/main.js"], { cwd: "/tmp", input: "", encoding: "utf8", timeout: ${String(CODE_SECONDS * 1000)}, maxBuffer: 1 << 24 });`,
  'process.stderr.write(String(p.stderr ?? "").slice(-2000));',
  'if (p.error || p.signal) { console.error("the program did not finish in time"); process.exit(1); }',
  'if (p.status !== 0) { console.error("the program exited with " + String(p.status)); process.exit(1); }',
  "const got = clean(String(p.stdout));",
  'if (line !== "") { const rows = got.split("\\n"); const n = Number(line); if (n > rows.length || rows[n - 1].trim() !== want.trim()) { console.error("line " + line + " of the output is something else"); process.exit(1); } }',
  'else if (want !== "" && got !== clean(want)) { console.error("the program printed something else"); process.exit(1); }',
  `fs.writeFileSync("/out/${CODE_OUTPUT}", "code-runs\\n");`,
  "",
].join("\n");

/** The claim in the one form the spec carries. */
export function normalizeCode(claim: CodeClaim): CodeClaim {
  if (!(CODE_LANGUAGES as readonly unknown[]).includes(claim.language)) {
    throw new SpecError(`language must be one of ${CODE_LANGUAGES.join(", ")}`);
  }
  const code = typeof claim.code === "string" ? claim.code.replace(/\r\n?/g, "\n") : "";
  if (code.trim() === "" || new TextEncoder().encode(code).length > MAX_CODE_LENGTH) {
    throw new SpecError(`code must be 1 to ${String(MAX_CODE_LENGTH)} bytes`);
  }
  const output = typeof claim.output === "string" ? claim.output.replace(/\r\n?/g, "\n") : "";
  if (new TextEncoder().encode(output).length > MAX_OUTPUT_LENGTH) {
    throw new SpecError(`output must be at most ${String(MAX_OUTPUT_LENGTH)} bytes`);
  }
  if (claim.line === undefined) return { language: claim.language, code, output };
  if (!Number.isInteger(claim.line) || claim.line < 1 || claim.line > MAX_CODE_LINE) {
    throw new SpecError(`line must be a whole number from 1 to ${String(MAX_CODE_LINE)}`);
  }
  if (output.trim() === "" || output.includes("\n")) {
    throw new SpecError("a line check needs exactly one line of output");
  }
  return { language: claim.language, code, output, line: claim.line };
}

const lineArg = (c: CodeClaim) => (c.line === undefined ? "" : String(c.line));

/** The spec of the claim "this code runs (and prints this)". */
export function codeRunsSpec(claim: CodeClaim): ReexecSpec {
  const c = normalizeCode(claim);
  const command =
    c.language === "python"
      ? ["python", "-c", PYTHON_WRAPPER, c.code, c.output, lineArg(c)]
      : ["node", "-e", NODE_WRAPPER, c.code, c.output, lineArg(c)];
  return parseSpec({
    version: "arl-reexec/1",
    container_digest: c.language === "python" ? PYTHON_IMAGE : NODE_IMAGE,
    inputs: [],
    command,
    workdir: ".",
    env: { TZ: "UTC" },
    outputs: [CODE_OUTPUT],
    limits: { seconds: CODE_SECONDS + 30, memory_mb: 512, cpus: 1 },
    expected_exit_code: 0,
    verifier_digest: VERIFIER_DIGEST,
  });
}

/** The result hash of a run that held. */
export function codeDeliverable(spec: ReexecSpec): Hex {
  return resultHash({
    version: RESULT_VERSION,
    spec_hash: specHash(spec),
    exit_code: 0,
    timed_out: false,
    outputs: [{ path: CODE_OUTPUT, sha256: CODE_SHA256 }],
  });
}

/** Reads a spec back as a code-runs claim, when it is exactly what `codeRunsSpec` builds. */
export function codeOf(spec: ReexecSpec): CodeClaim | undefined {
  if (spec.inputs.length !== 0 || spec.command.length !== 6) return undefined;
  const language: CodeLanguage | undefined =
    spec.command[2] === PYTHON_WRAPPER
      ? "python"
      : spec.command[2] === NODE_WRAPPER
        ? "node"
        : undefined;
  if (!language) return undefined;
  try {
    const claim = normalizeCode({
      language,
      code: spec.command[3] ?? "",
      output: spec.command[4] ?? "",
      ...(spec.command[5] ? { line: Number(spec.command[5]) } : {}),
    });
    return specHash(codeRunsSpec(claim)) === specHash(spec) ? claim : undefined;
  } catch {
    return undefined;
  }
}
