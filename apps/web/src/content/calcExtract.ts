// Finds the calculations in a text an AI assistant wrote, so a phone user can have them checked
// without typing anything: "340 × 12 / 100 = 40.80", "12% of 340 is 40.80", "340'ın %12'si 40,80".
// Each one becomes { expr, equals } in the form the calc check takes (digits, . + - * / ** and
// parentheses; packages/verifier/src/calc.ts). The person sees every row and can correct it
// before anything is sent, so a guess here never becomes a claim on its own.

export interface FoundCalc {
  /** The words the row was read from, to show next to it. */
  source: string;
  expr: string;
  equals: string;
}

export const MAX_FOUND = 8;
const EXPR_OK = /^[0-9.+\-*/() ]+$/;
const PLAIN = /^-?[0-9]{1,30}(\.[0-9]{1,12})?$/;

/**
 * One written number as plain digits with a dot for decimals, or undefined. Reads 1,234.56 and
 * 1.234,56 as thousands plus decimals, 40,80 as 40.80, and 1,234 or 1.234 (three digits after a
 * single separator) as a thousands group.
 */
export function plainNumber(written: string): string | undefined {
  let s = written.replace(/[\s '’_]/g, "");
  const neg = s.startsWith("-") || s.startsWith("−");
  s = s.replace(/^[-−+]/, "");
  if (!/^[0-9][0-9.,]*$/.test(s)) return undefined;
  const lastDot = s.lastIndexOf(".");
  const lastComma = s.lastIndexOf(",");
  if (lastDot >= 0 && lastComma >= 0) {
    const decimal = lastDot > lastComma ? "." : ",";
    const group = decimal === "." ? "," : ".";
    s = s.split(group).join("").replace(decimal, ".");
  } else {
    const sep = lastDot >= 0 ? "." : lastComma >= 0 ? "," : "";
    if (sep !== "") {
      const parts = s.split(sep);
      const tail = parts[parts.length - 1] ?? "";
      if (parts.length > 2 || tail.length === 3) s = parts.join("");
      else s = parts.join(".");
    }
  }
  const out = (neg ? "-" : "") + s;
  return PLAIN.test(out) ? out : undefined;
}

const NUM = String.raw`-?\d[\d., ']*\d|-?\d`;

/** "a op b op c" written with ×, x, ÷, · or ^ as people write it, as a calc expression. */
function exprOf(written: string): string | undefined {
  const tokens = written
    .replace(/[×xX·]/g, " * ")
    .replace(/÷|:/g, " / ")
    .replace(/\^/g, " ** ")
    .replace(/−|–/g, " - ")
    .match(new RegExp(`\\*\\*|[+\\-*/()]|${NUM}`, "g"));
  if (!tokens) return undefined;
  const out: string[] = [];
  for (const t of tokens) {
    if (/^[+\-*/()]$|^\*\*$/.test(t)) out.push(t);
    else {
      const n = plainNumber(t);
      if (n === undefined) return undefined;
      out.push(n.startsWith("-") ? `(${n})` : n);
    }
  }
  const expr = out.join(" ").replace(/\s+/g, " ").trim();
  if (!EXPR_OK.test(expr) || !/[+\-*/]/.test(expr.replace(/^\(-/, ""))) return undefined;
  return expr;
}

const ARITH = new RegExp(
  String.raw`((?:\(?\s*(?:${NUM})\s*\)?\s*(?:[+\-−–*/×xX÷·^]|\*\*)\s*)+\(?\s*(?:${NUM})\s*\)?)\s*(?:=|≈|equals|is|eşittir|eder)\s*(${NUM})`,
  "g",
);
// 12% of 340 is 40.80 · %12 of 340 = 40.80
const PERCENT_EN = new RegExp(
  String.raw`(?:%\s*(${NUM})|(${NUM})\s*%)\s*of\s*(${NUM})\s*(?:=|≈|is|equals)\s*(${NUM})`,
  "gi",
);
// 340'ın %12'si 40,80 · 340 TL'nin %12'si 40,80 TL eder
const PERCENT_TR = new RegExp(
  String.raw`(${NUM})\s*(?:[A-Za-zÇĞİÖŞÜçğıöşü₺$€]+)?['’]?\s*\w{0,4}\s+%\s*(${NUM})['’]?\s*\w{0,4}\s*(?:=|≈|:)?\s*(${NUM})`,
  "g",
);

/** The calculations found in a text, in the order they appear, at most MAX_FOUND. */
export function findCalculations(text: string): FoundCalc[] {
  const found: (FoundCalc & { at: number })[] = [];
  const add = (at: number, source: string, expr: string | undefined, eq: string | undefined) => {
    const equals = eq === undefined ? undefined : plainNumber(eq);
    if (expr === undefined || equals === undefined || expr.length > 200) return;
    if (found.some((f) => f.expr === expr && f.equals === equals)) return;
    found.push({ at, source: source.trim(), expr, equals });
  };
  for (const m of text.matchAll(PERCENT_EN)) {
    const pct = plainNumber(m[1] ?? m[2] ?? "");
    const base = plainNumber(m[3] ?? "");
    if (pct !== undefined && base !== undefined) {
      add(m.index, m[0], `${base} * ${pct} / 100`, m[4]);
    }
  }
  for (const m of text.matchAll(PERCENT_TR)) {
    const base = plainNumber(m[1] ?? "");
    const pct = plainNumber(m[2] ?? "");
    if (pct !== undefined && base !== undefined) {
      add(m.index, m[0], `${base} * ${pct} / 100`, m[3]);
    }
  }
  for (const m of text.matchAll(ARITH)) {
    add(m.index, m[0], exprOf(m[1] ?? ""), m[2]);
  }
  return found
    .sort((a, b) => a.at - b.at)
    .slice(0, MAX_FOUND)
    .map(({ source, expr, equals }) => ({ source, expr, equals }));
}
