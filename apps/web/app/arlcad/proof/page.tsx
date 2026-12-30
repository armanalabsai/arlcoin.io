import type { Metadata } from "next";
import Link from "next/link";

import { breadcrumbJsonLd } from "@/content/seo.ts";
import { OG_IMAGE } from "@/content/site.ts";
import { ArlcadProof } from "@/site/ArlcadProof.tsx";
import { JsonLd } from "@/site/JsonLd.tsx";
import { FactList, PageShell } from "@/site/PageShell.tsx";

const title = "Drawing proof for ARLCAD · ARL Protocol";
const description =
  "Record a drawing and anyone who holds the same file can check when it was recorded and that it is unchanged. The file never leaves your device.";

export const metadata: Metadata = {
  title,
  description,
  alternates: { canonical: "/arlcad/proof" },
  openGraph: { title, description, url: "/arlcad/proof", images: [OG_IMAGE] },
};

const link = "text-accent underline underline-offset-4";

export default function ArlcadProofPage() {
  return (
    <PageShell
      eyebrow="ARLCAD · ARL Protocol"
      title="Prove when a drawing was delivered."
      lead="Record a drawing once. Later, anyone who holds the same file can check here when it was recorded and that not one byte has changed since."
    >
      <JsonLd
        data={breadcrumbJsonLd([
          ["ARLCAD", "/arlcad"],
          ["Drawing proof", "/arlcad/proof"],
        ])}
      />

      <ArlcadProof />

      <FactList
        title="How it works"
        items={[
          "Your browser computes a digest of the file, a short fingerprint that changes if a single byte changes.",
          "Only the digest and the name you write are recorded, with the time. The drawing stays on your device.",
          "The first record of a file stands: recording the same file again changes neither the time nor the name.",
          "The person you sent the file to chooses it here and sees the record, or sees that there is none.",
          "Free, with no account and no wallet.",
        ]}
      />

      <FactList
        title="What the record says"
        items={[
          "That this exact file existed at the recorded time.",
          "The name on the record is the one its sender wrote; it is not a checked identity.",
        ]}
      />

      <p className="text-[15px] leading-[1.6] text-fg-muted">
        Drawings are made with{" "}
        <Link href="/arlcad" className={link}>
          ARLCAD
        </Link>
        , the free drawing and calculation program for surveyors and civil engineers.
      </p>
    </PageShell>
  );
}
