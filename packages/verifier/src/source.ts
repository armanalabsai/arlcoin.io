// A claim about quoted figures: "these figures appear in this document", such as the amounts,
// dates' numbers, rates or totals an AI assistant says it read from an invoice, a contract or a
// report. The document text travels inside the spec itself, so validators need no input file and
// no network: they read every number in the text the same way a person writes it (1.234,56 and
// 1,234.56 are the same number) and check that each stated figure is among them. Like a calc-match
// claim (calc.ts), a run in which every figure is found writes one fixed line, so the expected
// result is known in advance.

import type { Hex } from "viem";

import { PYTHON_IMAGE } from "./claim.ts";
import { VERIFIER_DIGEST } from "./make.ts";
import {
  EARLIER_SCRIPTS_UNTIL,
  PLAIN_NUMBER,
  ROUNDED_SCRIPTS_UNTIL,
  scriptsAt,
  type EarlierScript,
} from "./numbers.ts";
import { RESULT_VERSION, resultHash } from "./result.ts";
import { SpecError, parseSpec, specHash, type ReexecSpec } from "./spec.ts";

/** One stated figure, with the words it stood next to (shown to people, never checked). */
export interface SourceFigure {
  label: string;
  equals: string;
}

export const MAX_SOURCE_FIGURES = 16;
/** Longest document text, in UTF-8 bytes: the whole request must stay under the queue's 32 KiB. */
export const MAX_SOURCE_LENGTH = 16_000;
export const MAX_LABEL_LENGTH = 80;

export const SOURCE_OUTPUT = "result.txt";
export const SOURCE_TEXT = "source-match\n";
/** SHA-256 of SOURCE_TEXT (checked against node:crypto in the tests). */
export const SOURCE_SHA256 = "10a684071b321ee6ae404427764e4da6347369de0efe9feb4db7f4ccc75dedd3";

/**
 * The check itself (Python standard library only). Every run of digits, dots, commas and
 * apostrophes in the text is read as one number: with both a dot and a comma, the last one is the
 * decimal point; with one kind used once, it is the decimal point unless exactly three digits
 * follow it and at most three come before; otherwise it groups thousands. Thousands come in
 * groups of three with one mark (1.234.567 or 1'234'567): a run that is neither, such as a
 * version 1.2.3 or an address, is not joined into a figure, and its parts count one by one. A
 * hyphen right after a letter or a digit (INV-1250, a date, a range) is not a minus sign; any other
 * hyphen or U+2212 in front of a number is one, also with a currency between them (-$5, -USD 5),
 * and the number is then read as negative only. One with a space after it is a dash. A stated
 * figure holds when a number in the text has the same value (40.8 and 40,80 are equal). A figure
 * not found ends the run without the result file. `grouped: false` and `signed: false` give the scripts as requests carried them before.
 */
const sourceScript = (exact: boolean, grouped = true, signed = true): string =>
  [
    "import json, re, sys",
    ...(exact
      ? [
          "from decimal import Decimal, InvalidOperation, getcontext",
          "text = sys.argv[1]",
          "getcontext().prec = len(text) + 60",
        ]
      : ["from decimal import Decimal, InvalidOperation", "text = sys.argv[1]"]),
    "figures = json.loads(sys.argv[2])",
    "def plain(s):",
    ...(grouped
      ? [
          "    neg = s.startswith('-')",
          "    s = s.lstrip('-')",
          "    dot = s.rfind('.')",
          "    comma = s.rfind(',')",
          "    dec = None",
          "    if dot >= 0 and comma >= 0:",
          "        dec = '.' if dot > comma else ','",
          "    elif dot >= 0 or comma >= 0:",
          "        sep = '.' if dot >= 0 else ','",
          "        at = s.rfind(sep)",
          "        if s.count(sep) == 1 and (len(s) - at - 1 != 3 or at > 3):",
          "            dec = sep",
          "    whole, frac = s, ''",
          "    if dec is not None:",
          "        if s.count(dec) != 1:",
          "            return None",
          "        whole, frac = s.split(dec)",
          "        if not frac.isdigit():",
          "            return None",
          '    groups = re.split("[.,\']", whole)',
          '    if len(set(re.findall("[.,\']", whole))) > 1:',
          "        return None",
          "    if len(groups) > 1 and not 1 <= len(groups[0]) <= 3:",
          "        return None",
          "    if any(len(g) != 3 for g in groups[1:]):",
          "        return None",
          "    try:",
          "        v = Decimal(('-' if neg else '') + ''.join(groups) + ('.' + frac if frac else ''))",
        ]
      : [
          '    s = s.replace("\'", "")',
          "    neg = s.startswith('-')",
          "    s = s.lstrip('-')",
          "    dot = s.rfind('.')",
          "    comma = s.rfind(',')",
          "    if dot >= 0 and comma >= 0:",
          "        dec = '.' if dot > comma else ','",
          "        grp = ',' if dec == '.' else '.'",
          "        s = s.replace(grp, '')",
          "        s = s.replace(dec, '.')",
          "    elif dot >= 0 or comma >= 0:",
          "        sep = '.' if dot >= 0 else ','",
          "        parts = s.split(sep)",
          "        if len(parts) > 2 or len(parts[-1]) == 3:",
          "            s = ''.join(parts)",
          "        else:",
          "            s = '.'.join(parts)",
          "    try:",
          "        v = Decimal(('-' if neg else '') + s)",
        ]),
    "    except InvalidOperation:",
    "        return None",
    "    return v if v.is_finite() else None",
    "found = set()",
    ...(grouped && signed
      ? [
          'sign = r"(?:(?<!\\w)([-\\u2212])(?:[A-Z]{0,3}[$\\u20ac\\u00a3\\u00a5\\u20ba] ?|[A-Z]{3} ?)?)?"',
          'for m in re.finditer(sign + r"(\\d[\\d.,\']*\\d|\\d)", text):',
          "    v = plain(('-' if m.group(1) else '') + m.group(2))",
          '    values = [v] if v is not None else [Decimal(part) for part in re.findall(r"\\d+", m.group(2))]',
          "    for v in values:",
          "        found.add(v.normalize())",
        ]
      : grouped
        ? [
            'for m in re.finditer(r"(?<!\\d)-?\\d[\\d.,\']*\\d|(?<!\\d)-?\\d", text):',
            "    token = m.group(0)",
            "    values = [plain(token), plain(token.lstrip('-'))]",
            "    if values[1] is None:",
            '        values = [Decimal(part) for part in re.findall(r"\\d+", token)]',
            "    for v in values:",
            "        if v is not None:",
            "            found.add(v.normalize())",
          ]
        : [
            'for m in re.finditer(r"-?\\d[\\d.,\']*\\d|-?\\d", text):',
            "    for token in (m.group(0), m.group(0).lstrip('-')):",
            "        v = plain(token)",
            "        if v is not None:",
            "            found.add(v.normalize())",
          ]),
    "for f in figures:",
    "    want = Decimal(f['equals']).normalize()",
    "    if want not in found:",
    "        sys.exit(f['equals'] + ' is not in the document')",
    `with open("/out/${SOURCE_OUTPUT}", "w", newline="") as f:`,
    '    f.write("source-match\\n")',
    "",
  ].join("\n");

/**
 * The check as requests carry it now. Values are compared exactly: the precision is set above the
 * number of digits any figure in the text or the claim can have, so two long figures that differ
 * in their last digit are never taken for one (security report 2026-12-27).
 */
export const SOURCE_SCRIPT = sourceScript(true);
/**
 * Until when a request may carry the script that also read a negative value without its sign (unix
 * seconds, 2027-01-02T09:00:00Z): "-1,250.50" in the text backed the figure 1250.5 (security
 * report 2027-01-02). See EARLIER_SCRIPTS_UNTIL.
 */
export const UNSIGNED_SCRIPT_UNTIL = 1_798_880_400;
/** The scripts earlier requests carry: such a request is still read back as the claim it made. */
export const EARLIER_SOURCE_SCRIPTS: readonly EarlierScript[] = [
  { script: sourceScript(false, false), until: EARLIER_SCRIPTS_UNTIL },
  { script: sourceScript(true, false), until: ROUNDED_SCRIPTS_UNTIL },
  { script: sourceScript(true, true, false), until: UNSIGNED_SCRIPT_UNTIL },
];

/** The document text in the one form the spec carries: line ends as \n, no outer blank space. */
export function normalizeSource(text: string): string {
  const out = typeof text === "string" ? text.replace(/\r\n?/g, "\n").trim() : "";
  if (out === "" || new TextEncoder().encode(out).length > MAX_SOURCE_LENGTH) {
    throw new SpecError(
      `source must be the document text, 1 to ${String(MAX_SOURCE_LENGTH)} bytes`,
    );
  }
  return out;
}

/** The figures in the one form the spec carries: known keys only, in a fixed order. */
export function normalizeFigures(figures: readonly SourceFigure[]): SourceFigure[] {
  if (figures.length === 0 || figures.length > MAX_SOURCE_FIGURES) {
    throw new SpecError(`give 1 to ${String(MAX_SOURCE_FIGURES)} figures`);
  }
  return figures.map((f, i) => {
    const label = typeof f.label === "string" ? f.label.trim() : "";
    if (label.length > MAX_LABEL_LENGTH) {
      throw new SpecError(
        `figures[${String(i)}].label must be at most ${String(MAX_LABEL_LENGTH)} characters`,
      );
    }
    if (typeof f.equals !== "string" || !PLAIN_NUMBER.test(f.equals)) {
      throw new SpecError(
        `figures[${String(i)}].equals must be a plain number written as text, like "1250.50"`,
      );
    }
    return { label, equals: f.equals };
  });
}

/** The spec of the claim "these figures appear in this document". */
export function sourceMatchSpec(
  source: string,
  figures: readonly SourceFigure[],
  script = SOURCE_SCRIPT,
): ReexecSpec {
  return parseSpec({
    version: "arl-reexec/1",
    container_digest: PYTHON_IMAGE,
    inputs: [],
    command: [
      "python",
      "-c",
      script,
      normalizeSource(source),
      JSON.stringify(normalizeFigures(figures)),
    ],
    workdir: ".",
    env: { TZ: "UTC" },
    outputs: [SOURCE_OUTPUT],
    limits: { seconds: 60, memory_mb: 256, cpus: 1 },
    expected_exit_code: 0,
    verifier_digest: VERIFIER_DIGEST,
  });
}

/** The result hash of a run in which every figure was found. */
export function sourceDeliverable(spec: ReexecSpec): Hex {
  return resultHash({
    version: RESULT_VERSION,
    spec_hash: specHash(spec),
    exit_code: 0,
    timed_out: false,
    outputs: [{ path: SOURCE_OUTPUT, sha256: SOURCE_SHA256 }],
  });
}

/** Reads a spec back as a source-match claim, when it is exactly what `sourceMatchSpec` builds. */
export function sourceOf(
  spec: ReexecSpec,
  openedAt?: number,
): { source: string; figures: SourceFigure[] } | undefined {
  // A request opened before the script changed is read with the earlier script it carries; any
  // other request must carry today's (see EARLIER_SCRIPTS_UNTIL).
  const script = scriptsAt(SOURCE_SCRIPT, EARLIER_SOURCE_SCRIPTS, openedAt).find(
    (s) => s === spec.command[2],
  );
  if (spec.inputs.length !== 0 || spec.command.length !== 5 || script === undefined) {
    return undefined;
  }
  try {
    const source = normalizeSource(spec.command[3] ?? "");
    const figures = JSON.parse(spec.command[4] ?? "") as SourceFigure[];
    if (!Array.isArray(figures)) return undefined;
    const normal = normalizeFigures(figures);
    return specHash(sourceMatchSpec(source, normal, script)) === specHash(spec)
      ? { source, figures: normal }
      : undefined;
  } catch {
    return undefined;
  }
}
