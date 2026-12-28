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
 * Python lines shared by the scripts that compare a computed value with a stated one. `differs`
 * rounds an exact value (a Fraction) half up to the number of decimals the stated figure is
 * written with, and answers None when the two are equal, otherwise the value as rounded.
 */
export const DIFFERS_LINES: readonly string[] = [
  "def differs(got, equals):",
  "    sign, digits, exponent = Decimal(equals).as_tuple()",
  '    want = int("".join(map(str, digits)))',
  "    want = -want if sign else want",
  "    scaled = abs(got) * 10 ** -exponent",
  "    n = (2 * scaled.numerator + scaled.denominator) // (2 * scaled.denominator)",
  "    n = -n if got < 0 else n",
  "    if n == want:",
  "        return None",
  '    text = str(abs(n)).rjust(1 - exponent, "0")',
  "    if exponent:",
  '        text = text[:exponent] + "." + text[exponent:]',
  '    return ("-" if n < 0 else "") + text',
];

/**
 * The check itself (Python standard library only). A missing column, a cell that is not a plain
 * number, or a figure that differs ends the run without the result file. Empty cells are skipped.
 * Sums and means are exact (fractions, at any length), and a computed value is rounded half up to
 * the number of decimals the stated figure is written with. `exact: false` gives the script as
 * requests carried it before: 60 significant digits, and cells such as 1e3 read as numbers.
 */
const numbersScript = (strict: boolean, exact = true): string =>
  [
    exact ? "import csv, json, re, sys" : "import csv, json, sys",
    ...(exact
      ? [
          "from decimal import Decimal",
          "from fractions import Fraction",
          'PLAIN = re.compile(r"[+-]?([0-9]+(\\.[0-9]*)?|\\.[0-9]+)")',
          ...DIFFERS_LINES,
        ]
      : ["from decimal import Decimal, ROUND_HALF_UP, getcontext", "getcontext().prec = 60"]),
    "checks = json.loads(sys.argv[1])",
    `with open("${DATA_PATH}", newline="", encoding="utf-8-sig") as f:`,
    "    reader = csv.DictReader(f)",
    "    names = reader.fieldnames or []",
    ...(strict
      ? [
          "    for n in names:",
          "        if names.count(n) > 1:",
          '            sys.exit("column " + n + " is named more than once")',
          "    rows = []",
          "    for row in reader:",
          "        extra = row.pop(None, None)",
          "        n = len(names) + len(extra) if extra else sum(1 for v in row.values() if v is not None)",
          "        if n != len(names):",
          '            sys.exit("row %d has %d fields, the header has %d" % (reader.line_num, n, len(names)))',
          "        rows.append(row)",
        ]
      : ["    rows = list(reader)"]),
    "for c in checks:",
    '    if c["column"] not in names:',
    '        sys.exit("no column " + c["column"])',
    "    values = []",
    "    for row in rows:",
    '        cell = (row.get(c["column"]) or "").strip()',
    '        if cell == "":',
    "            continue",
    ...(exact
      ? [
          "        if not PLAIN.fullmatch(cell):",
          '            sys.exit("not a number: " + cell)',
          "        values.append(Fraction(Decimal(cell)))",
        ]
      : [
          "        value = Decimal(cell)",
          "        if not value.is_finite():",
          '            sys.exit("not a number: " + cell)',
          "        values.append(value)",
        ]),
    '    op = c["is"]',
    '    if op == "count":',
    exact ? "        got = Fraction(len(values))" : "        got = Decimal(len(values))",
    "    elif not values:",
    '        sys.exit("no values in " + c["column"])',
    '    elif op == "sum":',
    exact ? "        got = sum(values, Fraction(0))" : "        got = sum(values, Decimal(0))",
    '    elif op == "mean":',
    exact
      ? "        got = sum(values, Fraction(0)) / len(values)"
      : "        got = sum(values, Decimal(0)) / len(values)",
    '    elif op == "min":',
    "        got = min(values)",
    '    elif op == "max":',
    "        got = max(values)",
    "    else:",
    '        sys.exit("unknown check " + op)',
    ...(exact
      ? [
          '    shown = differs(got, c["equals"])',
          "    if shown is not None:",
          '        sys.exit(c["column"] + " " + op + " is " + shown + ", not " + c["equals"])',
        ]
      : [
          '    want = Decimal(c["equals"])',
          "    step = Decimal(1).scaleb(want.as_tuple().exponent)",
          "    if got.quantize(step, rounding=ROUND_HALF_UP) != want:",
          '        sys.exit(c["column"] + " " + op + " is " + str(got) + ", not " + c["equals"])',
        ]),
    `with open("/out/${MATCH_OUTPUT}", "w", newline="") as f:`,
    '    f.write("numbers-match\\n")',
    "",
  ].join("\n");

/**
 * The check as requests carry it now. A file that names a column twice, or has a row with more or
 * fewer fields than the header, ends the run: which cell a figure is read from is then never in
 * doubt (security report 2026-12-27).
 */
export const NUMBERS_SCRIPT = numbersScript(true);
/**
 * Until when a request may carry an earlier script and still be read as the claim (unix seconds,
 * 2026-12-27T11:00:00Z, just after the scripts changed). The earlier scripts are public: without
 * this bound a new request could carry one and be shown as the claim, checked the looser way.
 */
export const EARLIER_SCRIPTS_UNTIL = 1_798_369_200;
/**
 * The same bound for the scripts that computed at 60 significant digits (unix seconds,
 * 2026-12-28T15:00:00Z): a sum or a calculation whose terms cancel past that length came out
 * wrong (security report 2026-12-27).
 */
export const ROUNDED_SCRIPTS_UNTIL = 1_798_470_000;
/** A script requests carried earlier, and until when a request opened with it reads as the claim. */
export interface EarlierScript {
  script: string;
  until: number;
}
/** The scripts earlier requests carry: such a request is still read back as the claim it made. */
export const EARLIER_NUMBERS_SCRIPTS: readonly EarlierScript[] = [
  { script: numbersScript(false, false), until: EARLIER_SCRIPTS_UNTIL },
  { script: numbersScript(true, false), until: ROUNDED_SCRIPTS_UNTIL },
];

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
export function numbersMatchSpec(input: NumbersMatchInput, script = NUMBERS_SCRIPT): ReexecSpec {
  return parseSpec({
    version: "arl-reexec/1",
    container_digest: PYTHON_IMAGE,
    inputs: [{ kind: "file", path: DATA_PATH, url: input.file, sha256: input.sha256 }],
    command: ["python", "-c", script, JSON.stringify(normalizeChecks(input.checks))],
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

/** The scripts a request opened at `openedAt` (unix seconds) may carry and be read as a claim. */
export function scriptsAt(
  now: string,
  earlier: readonly EarlierScript[],
  openedAt: number | undefined,
): readonly string[] {
  if (openedAt === undefined) return [now];
  return [now, ...earlier.filter((e) => openedAt < e.until).map((e) => e.script)];
}

/** Reads a spec back as a numbers-match claim, when it is exactly what `numbersMatchSpec` builds. */
export function numbersOf(spec: ReexecSpec, openedAt?: number): NumbersMatchInput | undefined {
  const input = spec.inputs[0];
  if (spec.inputs.length !== 1 || input?.kind !== "file" || spec.command.length !== 4) {
    return undefined;
  }
  try {
    const checks = JSON.parse(spec.command[3] ?? "") as NumberCheck[];
    if (!Array.isArray(checks)) return undefined;
    const claim = { file: input.url, sha256: input.sha256, checks: normalizeChecks(checks) };
    // A claim made before the script changed is still that claim: a request opened before the
    // change is read with the earlier script it carries. Any other request must carry today's.
    const script = scriptsAt(NUMBERS_SCRIPT, EARLIER_NUMBERS_SCRIPTS, openedAt).find(
      (s) => s === spec.command[2],
    );
    if (script === undefined) return undefined;
    return specHash(numbersMatchSpec(claim, script)) === specHash(spec) ? claim : undefined;
  } catch {
    return undefined;
  }
}
