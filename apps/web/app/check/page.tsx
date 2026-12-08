import type { Metadata } from "next";

import { OG_IMAGE } from "@/content/site.ts";
import { PageShell } from "@/site/PageShell.tsx";
import { PhoneCheck } from "@/site/PhoneCheck.tsx";

const title = "Is the AI right? · ARL Protocol";
const description =
  "Have staked validators re-check an AI answer: its math, the figures it quotes from your document and the code it wrote. Free, no account.";

export const metadata: Metadata = {
  title,
  description,
  alternates: { canonical: "/check" },
  openGraph: { title, description, url: "/check", images: [OG_IMAGE] },
};

export default function CheckPage() {
  return (
    <PageShell
      eyebrow="Check"
      title="Is the AI right?"
      lead="Share or paste an AI answer. Validators with ARL at stake recompute its calculations, check its figures against your document and run its code, and each check gets its own proof."
    >
      <PhoneCheck />
    </PageShell>
  );
}
