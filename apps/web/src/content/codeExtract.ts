// Reads an AI assistant's answer the way a phone user shares it and pulls out what the document
// and code checks take: the figures it states (for "are these in my document?") and the program
// it wrote with the output it says that program prints (for "does this code run?"). Every value is
// shown to the person and can be corrected before anything is sent.

import { plainNumber } from "./calcExtract.ts";

export interface FoundFigure {
  /** The words just before the figure, to tell the rows apart. */
  label: string;
  equals: string;
}

export const MAX_FIGURES = 16;
const NUM = /-?\d[\d.,']*\d|-?\d/g;

/** The figures an answer states, in order, without repeats, at most MAX_FIGURES. */
export function findFigures(text: string): FoundFigure[] {
  const out: FoundFigure[] = [];
  for (const m of text.matchAll(NUM)) {
    const equals = plainNumber(m[0]);
    if (equals === undefined || out.some((f) => f.equals === equals)) continue;
    const before =
      text
        .slice(Math.max(0, m.index - 40), m.index)
        .split("\n")
        .pop() ?? "";
    const label = (before.split(/[\d.,;:()]+/).pop() ?? "")
      .replace(/[^\p{L}%$€₺ ]+/gu, " ")
      .trim()
      .split(/\s+/)
      .slice(-3)
      .join(" ");
    out.push({ label, equals });
    if (out.length === MAX_FIGURES) break;
  }
  return out;
}

export interface FoundCode {
  language: "python" | "node";
  code: string;
  output: string;
}

const FENCE = /```([\w+-]*)[^\n]*\n([\s\S]*?)```/g;
const JS_TAGS = new Set(["js", "javascript", "node", "nodejs", "mjs", "cjs"]);
const OUTPUT_TAGS = new Set(["", "text", "txt", "output", "console", "shell", "plaintext"]);

/** Which language a program is written in, from its fence tag or its look. */
export function guessLanguage(code: string, tag = ""): "python" | "node" {
  if (JS_TAGS.has(tag.toLowerCase())) return "node";
  if (tag.toLowerCase().startsWith("py")) return "python";
  return /console\.log|=>|\b(const|let|function)\s|require\(/.test(code) ? "node" : "python";
}

/** The first program in an answer and, when the next fenced block looks like output, that output. */
export function findCode(text: string): FoundCode | undefined {
  const blocks = [...text.matchAll(FENCE)].map((m) => ({
    tag: (m[1] ?? "").toLowerCase(),
    body: (m[2] ?? "").replace(/\n$/, ""),
  }));
  const at = blocks.findIndex((b) => !OUTPUT_TAGS.has(b.tag) || blocks.length === 1);
  const program = blocks[at];
  if (!program) return undefined;
  const next = blocks[at + 1];
  return {
    language: guessLanguage(program.body, program.tag),
    code: program.body,
    output: next && OUTPUT_TAGS.has(next.tag) ? next.body : "",
  };
}
