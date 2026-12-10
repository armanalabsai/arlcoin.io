import { readFileSync } from "node:fs";
import path from "node:path";

import { DOCS } from "@/content/docs.ts";
import { FAQ } from "@/content/faq.ts";

// Generated at build time; required for the static GitHub Pages export.
export const dynamic = "force-static";

// llms-full.txt: the short llms.txt index followed by the FAQ and the full text of the documents
// an assistant most often needs to answer a question about ARL, in one plain-text file, so that
// answer engines can quote ARL from its own words instead of a third-party summary.
const repoRoot = path.join(process.cwd(), "..", "..");

const FULL_TEXT_DOCS = [
  "quickstart",
  "architecture",
  "agent-api",
  "frameworks",
  "verification-service",
  "verifiable-execution",
  "payments",
  "x402-arl-escrow",
  "jobs",
  "arl-proof",
  "run-a-validator",
  "tokenomics",
] as const;

const read = (rel: string) =>
  readFileSync(path.join(/* turbopackIgnore: true */ repoRoot, rel), "utf8").trim();

export function GET(): Response {
  const parts = [read("apps/web/public/llms.txt"), "", "## Frequently asked questions", ""];
  for (const f of FAQ) parts.push(`### ${f.question}`, "", f.answer, "");
  for (const slug of FULL_TEXT_DOCS) {
    const doc = DOCS.find((d) => d.slug === slug);
    if (!doc) continue;
    parts.push(
      `## ${doc.title}`,
      "",
      `Source: https://arlcoin.io/docs/${doc.slug}/`,
      "",
      read(doc.source),
      "",
    );
  }
  return new Response(parts.join("\n"), {
    headers: { "content-type": "text/plain; charset=utf-8" },
  });
}
