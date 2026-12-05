// A claim about figures: "column X of this file sums to Y" (or counts, averages, has this
// smallest or largest value). The file is pinned by its SHA-256 and the check is a fixed script
// carried in the spec itself, so validators need nothing but the file: they fetch it, compare its
// hash, recompute in a container without network and sign what they got. Like a tests-pass claim
// (claim.ts), the spec writes one fixed line when every figure holds, so the expected result is
// known before anyone runs it.

import type { Hex } from "viem";

import { PYTHON_IMAGE } from "./claim.ts";
import { VERIFIER_DIGEST } from "./make.ts";
import { RESULT_VERSION, resultHash } from "./result.ts";
import { SpecError, parseSpec, specHash, type ReexecSpec } from "./spec.ts";

export const NUMBER_OPS = ["sum", "count", "mean", "min", "max"] as const;
export type NumberOp = (typeof NUMBER_OPS)[number];

/** One stated figure: `is` of `column` equals `equals`, at the precision `equals` is written in. */
export interface NumberCheck {
  column: string;
  is: NumberOp;
  equals: string;
}

export const MAX_NUMBER_CHECKS = 16;
/** A plain decimal number: no exponent, no thousands separator. */
export const PLAIN_NUMBER = /^-?[0-9]{1,30}(\.[0-9]{1,12})?$/;

/** The file a run writes when every figure holds, and its content. */
export const MATCH_OUTPUT = "result.txt";
export const MATCH_TEXT = "numbers-match\n";
/** SHA-256 of MATCH_TEXT (checked against node:crypto in the tests). */
export const MATCH_SHA256 = "512166f0309f06046e7f400cc8fdb0869606b0970f457a26579d27a9521fa3f7";

const DATA_PATH = "data.csv";

/**
 * The check itself (Python standard library only). A missing column, a cell that is not a plain
 * number, or a figure that differs ends the run without the result file. Empty cells are skipped.
 * A computed value is rounded half up to the number of decimals the stated figure is written with.
 */
export const NUMBERS_SCRIPT = [
  "import csv, json, sys",
  "from decimal import Decimal, ROUND_HALF_UP, getcontext",
  "getcontext().prec = 60",
  "checks = json.loads(sys.argv[1])",
  `with open("${DATA_PATH}", newline="", encoding="utf-8-sig") as f:`,
  "    reader = csv.DictReader(f)",
  "    names = reader.fieldnames or []",
  "    rows = list(reader)",
  "for c in checks:",
  '    if c["column"] not in names:',
  '        sys.exit("no column " + c["column"])',
  "    values = []",
  "    for row in rows:",
  '        cell = (row.get(c["column"]) or "").strip()',
  '        if cell == "":',
  "            continue",
  "        value = Decimal(cell)",
  "        if not value.is_finite():",
  '            sys.exit("not a number: " + cell)',
  "        values.append(value)",
  '    op = c["is"]',
  '    if op == "count":',
  "        got = Decimal(len(values))",
  "    elif not values:",
  '        sys.exit("no values in " + c["column"])',
  '    elif op == "sum":',
  "        got = sum(values, Decimal(0))",
  '    elif op == "mean":',
  "        got = sum(values, Decimal(0)) / len(values)",
  '    elif op == "min":',
  "        got = min(values)",
  '    elif op == "max":',
  "        got = max(values)",
  "    else:",
  '        sys.exit("unknown check " + op)',
  '    want = Decimal(c["equals"])',
  "    step = Decimal(1).scaleb(want.as_tuple().exponent)",
  "    if got.quantize(step, rounding=ROUND_HALF_UP) != want:",
  '        sys.exit(c["column"] + " " + op + " is " + str(got) + ", not " + c["equals"])',
  `with open("/out/${MATCH_OUTPUT}", "w", newline="") as f:`,
  '    f.write("numbers-match\\n")',
  "",
].join("\n");

export interface NumbersMatchInput {
  /** https URL of the CSV file (UTF-8, first row holds the column names). */
  file: string;
  /** SHA-256 of the file, lowercase hex. */
  sha256: string;
  checks: readonly NumberCheck[];
}

/** The checks in the one form the spec carries: known keys only, in a fixed order. */
export function normalizeChecks(checks: readonly NumberCheck[]): NumberCheck[] {
  if (checks.length === 0 || checks.length > MAX_NUMBER_CHECKS) {
    throw new SpecError(`give 1 to ${String(MAX_NUMBER_CHECKS)} checks`);
  }
  return checks.map((c, i) => {
    if (typeof c.column !== "string" || c.column === "" || c.column.length > 200) {
      throw new SpecError(`checks[${String(i)}].column must name a column`);
    }
    if (!(NUMBER_OPS as readonly unknown[]).includes(c.is)) {
      throw new SpecError(`checks[${String(i)}].is must be one of ${NUMBER_OPS.join(", ")}`);
    }
    if (typeof c.equals !== "string" || !PLAIN_NUMBER.test(c.equals)) {
      throw new SpecError(
        `checks[${String(i)}].equals must be a plain number written as text, like "1250.50"`,
      );
    }
    return { column: c.column, is: c.is, equals: c.equals };
  });
}

/** The spec of the claim "these figures hold for this file". */
export function numbersMatchSpec(input: NumbersMatchInput): ReexecSpec {
  return parseSpec({
    version: "arl-reexec/1",
    container_digest: PYTHON_IMAGE,
    inputs: [{ kind: "file", path: DATA_PATH, url: input.file, sha256: input.sha256 }],
    command: ["python", "-c", NUMBERS_SCRIPT, JSON.stringify(normalizeChecks(input.checks))],
    workdir: ".",
    env: { TZ: "UTC" },
    outputs: [MATCH_OUTPUT],
    limits: { seconds: 120, memory_mb: 512, cpus: 1 },
    expected_exit_code: 0,
    verifier_digest: VERIFIER_DIGEST,
  });
}

/** The result hash of a run in which every figure held: the deliverable such a request names. */
export function matchDeliverable(spec: ReexecSpec): Hex {
  return resultHash({
    version: RESULT_VERSION,
    spec_hash: specHash(spec),
    exit_code: 0,
    timed_out: false,
    outputs: [{ path: MATCH_OUTPUT, sha256: MATCH_SHA256 }],
  });
}

/** Reads a spec back as a numbers-match claim, when it is exactly what `numbersMatchSpec` builds. */
export function numbersOf(spec: ReexecSpec): NumbersMatchInput | undefined {
  const input = spec.inputs[0];
  if (spec.inputs.length !== 1 || input?.kind !== "file" || spec.command.length !== 4) {
    return undefined;
  }
  try {
    const checks = JSON.parse(spec.command[3] ?? "") as NumberCheck[];
    if (!Array.isArray(checks)) return undefined;
    const claim = { file: input.url, sha256: input.sha256, checks: normalizeChecks(checks) };
    return specHash(numbersMatchSpec(claim)) === specHash(spec) ? claim : undefined;
  } catch {
    return undefined;
  }
}
