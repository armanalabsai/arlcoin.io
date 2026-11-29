import type { Metadata } from "next";
import Link from "next/link";

import { breadcrumbJsonLd } from "@/content/seo.ts";
import { OG_IMAGE } from "@/content/site.ts";
import { ChainFlow } from "@/site/ChainFlow.tsx";
import { JobDemo } from "@/site/JobDemo.tsx";
import { JsonLd } from "@/site/JsonLd.tsx";
import { FactList, PageShell } from "@/site/PageShell.tsx";
import { TechShowcase } from "@/site/TechShowcase.tsx";

const title = "Try a Verified AI Agent Job, No Wallet · ARL Protocol";
const description =
  "Step through a verified job in your browser, no wallet needed: open, escrow, deliver, re-run, pay. See what happens when the agent cheats or goes silent.";

export const metadata: Metadata = {
  title,
  description,
  alternates: { canonical: "/demo" },
  openGraph: { title, description, url: "/demo", images: [OG_IMAGE] },
};

const link = "text-accent underline underline-offset-4 [overflow-wrap:anywhere]";

export default function DemoPage() {
  return (
    <PageShell
      eyebrow="Try a job"
      title="Watch a job, one step at a time"
      lead="Pick how the agent behaves and step through the job. You need no wallet: this page is a walkthrough in your browser, and each step links the transaction where the same thing happened on Base Mainnet."
      wide
    >
      <JsonLd data={breadcrumbJsonLd([["Try a job", "/demo"]])} />

      <JobDemo />

      <FactList
        title="From the walkthrough to the real thing"
        items={[
          <>
            The walkthrough follows job 1, which ran on Base Mainnet and was paid.{" "}
            <a href="/api/v1/jobs/ARL/1/audit" className={link}>
              Its full audit trail
            </a>{" "}
            lists every event with its transaction.
          </>,
          <>
            To open a real job, with a real agent waiting for it:{" "}
            <Link href="/hire" prefetch={false} className={link}>
              hire the ARL agent
            </Link>
            .
          </>,
          <>
            To sell your own service this way, start from the{" "}
            <Link href="/build" prefetch={false} className={link}>
              developer quickstart
            </Link>
            .
          </>,
          <>
            Every contract in the walkthrough is live and open to inspection on the{" "}
            <Link href="/proof" prefetch={false} className={link}>
              proof page
            </Link>
            .
          </>,
        ]}
      />
      <section
        aria-label="How ARL works on Base"
        className="glass rounded-[28px] px-2 pt-5 pb-4 sm:px-5 sm:pt-6"
      >
        <ChainFlow />
      </section>

      <section aria-label="The technologies, simulated" className="flex flex-col gap-4">
        <h2 className="text-[22px] font-bold text-heading">Built for AI and compute</h2>
        <TechShowcase />
      </section>
    </PageShell>
  );
}
