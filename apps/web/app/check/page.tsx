import type { Metadata } from "next";

import { OG_IMAGE } from "@/content/site.ts";
import { PageShell } from "@/site/PageShell.tsx";
import { PhoneCheck } from "@/site/PhoneCheck.tsx";

const title = "Is the AI's math right? · ARL Protocol";
const description =
  "Share an answer from ChatGPT, Claude or Gemini and have its calculations recomputed by staked validators. Free, no account.";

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
      title="Is the AI's math right?"
      lead="Share or paste an AI answer. Every calculation in it is recomputed exactly by validators with ARL at stake, and each one gets its own proof."
    >
      <PhoneCheck />
    </PageShell>
  );
}
