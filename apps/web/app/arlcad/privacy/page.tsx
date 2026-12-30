import type { Metadata } from "next";
import Link from "next/link";

import { ARLCAD_PRIVACY } from "@/content/arlcad.ts";
import { breadcrumbJsonLd } from "@/content/seo.ts";
import { OG_IMAGE } from "@/content/site.ts";
import { JsonLd } from "@/site/JsonLd.tsx";
import { FactList, PageShell } from "@/site/PageShell.tsx";

const title = "ARLCAD privacy · ARL Protocol";
const description =
  "What ARLCAD sends off your device, what it sends only when you use a feature, and what stays with you. No account, no ads, no tracking.";

export const metadata: Metadata = {
  title,
  description,
  alternates: { canonical: "/arlcad/privacy" },
  openGraph: { title, description, url: "/arlcad/privacy", images: [OG_IMAGE] },
};

const link = "text-accent underline underline-offset-4";

export default function ArlcadPrivacyPage() {
  return (
    <PageShell
      eyebrow="ARLCAD · ARL Protocol"
      title="Your drawings stay with you."
      lead="ARLCAD has no account, no ads and no tracking. This page lists everything the program sends off your device, and when."
    >
      <JsonLd
        data={breadcrumbJsonLd([
          ["ARLCAD", "/arlcad"],
          ["Privacy", "/arlcad/privacy"],
        ])}
      />

      {ARLCAD_PRIVACY.map((section) => (
        <FactList key={section.id} title={section.title} items={section.items} />
      ))}

      <p className="text-[15px] leading-[1.6] text-fg-muted">
        Back to{" "}
        <Link href="/arlcad" className={link}>
          ARLCAD
        </Link>
        , the free drawing and calculation program for surveyors and civil engineers.
      </p>
    </PageShell>
  );
}
