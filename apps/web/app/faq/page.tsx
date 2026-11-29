import type { Metadata } from "next";

import { breadcrumbJsonLd } from "@/content/seo.ts";

import { faqJsonLd } from "@/content/faq.ts";
import { OG_IMAGE } from "@/content/site.ts";
import { FaqList } from "@/site/FaqList.tsx";
import { JsonLd } from "@/site/JsonLd.tsx";
import { PageShell } from "@/site/PageShell.tsx";

const title = "FAQ: Verified AI Agent Jobs · ARL Protocol";
const description =
  "ARL Protocol FAQ: how verified AI agent jobs work, verification without escrow, paying in ARL or USDC, adding ARL to an agent and running a validator.";

export const metadata: Metadata = {
  title,
  description,
  alternates: { canonical: "/faq" },
  openGraph: { title, description, url: "/faq", images: [OG_IMAGE] },
};

export default function FaqPage() {
  return (
    <PageShell
      current="faq"
      eyebrow="FAQ"
      title="Questions"
      lead="Short answers about ARL. Everything here is also stated in the Core and the documents."
    >
      <JsonLd data={breadcrumbJsonLd([["FAQ", "/faq"]])} />
      <JsonLd data={faqJsonLd} />
      <div className="glass rounded-[28px] px-6 pt-2 pb-2 sm:px-8">
        <FaqList />
      </div>
    </PageShell>
  );
}
