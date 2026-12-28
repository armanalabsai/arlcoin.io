// A claim about arithmetic: "this calculation gives this result", such as a monthly payment, a
// percentage, a total or a unit conversion that an AI assistant worked out. The calculations
// travel inside the spec itself and the check is a fixed script, so validators need no input
// file and no network: they evaluate each expression exactly (decimal arithmetic, no floating
// point) in a container and sign what they got. Like a numbers-match claim (numbers.ts), a run in
// which every result holds writes one fixed line, so the expected result is known in advance.

import type { Hex } from "viem";

import { PYTHON_IMAGE } from "./claim.ts";
import { VERIFIER_DIGEST } from "./make.ts";
import {
  DIFFERS_LINES,
  PLAIN_NUMBER,
  ROUNDED_SCRIPTS_UNTIL,
  scriptsAt,
  type EarlierScript,
} from "./numbers.ts";
import { RESULT_VERSION, resultHash } from "./result.ts";
import { SpecError, parseSpec, specHash, type ReexecSpec } from "./spec.ts";

/** One stated calculation: `expr` evaluates to `equals`, at the precision `equals` is written in. */
export interface CalcCheck {
  expr: string;
  equals: string;
}

export const MAX_CALC_CHECKS = 16;
export const MAX_EXPR_LENGTH = 200;
/** Digits, a decimal point, + - * / ** and parentheses. No names, no other operators. */
export const CALC_EXPR = /^[0-9.+\-*/() ]+$/;

/** The file a run writes when every result holds, and its content. */
export const CALC_OUTPUT = "result.txt";
export const CALC_TEXT = "calc-match\n";
/** SHA-256 of CALC_TEXT (checked against node:crypto in the tests). */
export const CALC_SHA256 = "b9845cf75d73aaed200bcd4f896a73b02d36529f46cb22e7a2b3216f718cddf4";

/**
 * The check itself (Python standard library only). Each expression is parsed, never executed:
 * only numbers, + - * / **, unary minus and parentheses are accepted, every number is read as an
 * exact decimal, and a power needs a whole exponent from -1000 to 1000. The arithmetic is exact
 * (fractions, at any length): nothing is rounded until the result is compared, rounded half up to
 * the number of decimals the stated result is written with. A wrong result, a division by zero
 * or anything else ends the run without the result file. `exact: false` gives the script as
 * requests carried it before: decimal arithmetic at 60 significant digits.
 */
const calcScript = (exact: boolean): string =>
  [
    "import ast, json, sys",
    ...(exact
      ? ["from decimal import Decimal", "from fractions import Fraction", ...DIFFERS_LINES]
      : ["from decimal import Decimal, ROUND_HALF_UP, getcontext", "getcontext().prec = 60"]),
    "checks = json.loads(sys.argv[1])",
    "def ev(n, src):",
    "    if isinstance(n, ast.Expression):",
    "        return ev(n.body, src)",
    "    if isinstance(n, ast.Constant) and type(n.value) in (int, float):",
    exact
      ? "        return Fraction(Decimal(ast.get_source_segment(src, n)))"
      : "        return Decimal(ast.get_source_segment(src, n))",
    "    if isinstance(n, ast.UnaryOp) and isinstance(n.op, (ast.UAdd, ast.USub)):",
    "        v = ev(n.operand, src)",
    "        return -v if isinstance(n.op, ast.USub) else v",
    "    if isinstance(n, ast.BinOp):",
    "        a = ev(n.left, src)",
    "        b = ev(n.right, src)",
    "        if isinstance(n.op, ast.Add):",
    "            return a + b",
    "        if isinstance(n.op, ast.Sub):",
    "            return a - b",
    "        if isinstance(n.op, ast.Mult):",
    "            return a * b",
    "        if isinstance(n.op, ast.Div):",
    "            if b == 0:",
    '                sys.exit("division by zero")',
    "            return a / b",
    "        if isinstance(n.op, ast.Pow):",
    exact
      ? "            if b.denominator != 1 or abs(b) > 1000:"
      : "            if b != b.to_integral_value() or abs(b) > 1000:",
    '                sys.exit("exponent must be a whole number from -1000 to 1000")',
    "            if a == 0 and b < 0:",
    '                sys.exit("division by zero")',
    "            return a ** int(b)",
    '    sys.exit("not allowed in a calculation")',
    "for c in checks:",
    '    src = c["expr"]',
    '    got = ev(ast.parse(src, mode="eval"), src)',
    ...(exact
      ? [
          '    shown = differs(got, c["equals"])',
          "    if shown is not None:",
          '        sys.exit(src + " is " + shown + ", not " + c["equals"])',
        ]
      : [
          '    want = Decimal(c["equals"])',
          "    step = Decimal(1).scaleb(want.as_tuple().exponent)",
          "    if got.quantize(step, rounding=ROUND_HALF_UP) != want:",
          '        sys.exit(src + " is " + str(got) + ", not " + c["equals"])',
        ]),
    `with open("/out/${CALC_OUTPUT}", "w", newline="") as f:`,
    '    f.write("calc-match\\n")',
    "",
  ].join("\n");

/** The check as requests carry it now. */
export const CALC_SCRIPT = calcScript(true);
/**
 * The script earlier requests carry: one opened before the change is still read back as the claim
 * it made (see ROUNDED_SCRIPTS_UNTIL).
 */
export const EARLIER_CALC_SCRIPTS: readonly EarlierScript[] = [
  { script: calcScript(false), until: ROUNDED_SCRIPTS_UNTIL },
];

/** The calculations in the one form the spec carries: known keys only, in a fixed order. */
export function normalizeCalcChecks(checks: readonly CalcCheck[]): CalcCheck[] {
  if (checks.length === 0 || checks.length > MAX_CALC_CHECKS) {
    throw new SpecError(`give 1 to ${String(MAX_CALC_CHECKS)} calculations`);
  }
  return checks.map((c, i) => {
    const expr = typeof c.expr === "string" ? c.expr.trim() : "";
    if (expr === "" || expr.length > MAX_EXPR_LENGTH || !CALC_EXPR.test(expr)) {
      throw new SpecError(
        `checks[${String(i)}].expr must be a calculation of up to ${String(MAX_EXPR_LENGTH)} characters using digits, . + - * / ** and parentheses`,
      );
    }
    if (typeof c.equals !== "string" || !PLAIN_NUMBER.test(c.equals)) {
      throw new SpecError(
        `checks[${String(i)}].equals must be a plain number written as text, like "1250.50"`,
      );
    }
    return { expr, equals: c.equals };
  });
}

/** The spec of the claim "these calculations give these results". */
export function calcMatchSpec(checks: readonly CalcCheck[], script = CALC_SCRIPT): ReexecSpec {
  return parseSpec({
    version: "arl-reexec/1",
    container_digest: PYTHON_IMAGE,
    inputs: [],
    command: ["python", "-c", script, JSON.stringify(normalizeCalcChecks(checks))],
    workdir: ".",
    env: { TZ: "UTC" },
    outputs: [CALC_OUTPUT],
    limits: { seconds: 60, memory_mb: 256, cpus: 1 },
    expected_exit_code: 0,
    verifier_digest: VERIFIER_DIGEST,
  });
}

/** The result hash of a run in which every result held: the deliverable such a request names. */
export function calcDeliverable(spec: ReexecSpec): Hex {
  return resultHash({
    version: RESULT_VERSION,
    spec_hash: specHash(spec),
    exit_code: 0,
    timed_out: false,
    outputs: [{ path: CALC_OUTPUT, sha256: CALC_SHA256 }],
  });
}

/** Reads a spec back as a calc-match claim, when it is exactly what `calcMatchSpec` builds. */
export function calcOf(spec: ReexecSpec, openedAt?: number): CalcCheck[] | undefined {
  if (spec.inputs.length !== 0 || spec.command.length !== 4) return undefined;
  try {
    const checks = JSON.parse(spec.command[3] ?? "") as CalcCheck[];
    if (!Array.isArray(checks)) return undefined;
    const normal = normalizeCalcChecks(checks);
    // A request opened before the script changed is read with the earlier script it carries.
    const script = scriptsAt(CALC_SCRIPT, EARLIER_CALC_SCRIPTS, openedAt).find(
      (s) => s === spec.command[2],
    );
    if (script === undefined) return undefined;
    return specHash(calcMatchSpec(normal, script)) === specHash(spec) ? normal : undefined;
  } catch {
    return undefined;
  }
}
