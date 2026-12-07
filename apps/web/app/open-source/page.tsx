import type { Metadata } from "next";
import Link from "next/link";

import { OPEN_SOURCE_CHECKS, badgeUrl, commitUrl, proofUrl } from "@/content/openSource.ts";
import { breadcrumbJsonLd } from "@/content/seo.ts";
import { OG_IMAGE } from "@/content/site.ts";
import { JsonLd } from "@/site/JsonLd.tsx";
import { FactList, PageShell } from "@/site/PageShell.tsx";

const title = "Open-source test suites re-run by validators · ARL Protocol";
const description =
  "Popular open-source projects whose test suites staked ARL validators re-ran at an exact commit, each with its public proof and live badge.";

export const metadata: Metadata = {
  title,
  description,
  alternates: { canonical: "/open-source" },
  openGraph: { title, description, url: "/open-source", images: [OG_IMAGE] },
};

const link = "text-accent underline underline-offset-4";

export default function OpenSourcePage() {
  return (
    <PageShell
      eyebrow="Open source"
      title="Popular projects, tests re-run by validators."
      lead="We picked well-known open-source projects and asked the ARL validators to re-run their test suites at an exact commit, in an isolated container with no network. Each card below passed, and links to its proof."
      wide
    >
      <JsonLd data={breadcrumbJsonLd([["Open source", "/open-source"]])} />

      <ul className="grid gap-4 sm:grid-cols-2">
        {OPEN_SOURCE_CHECKS.map((c) => (
          <li key={c.requestId} className="glass flex flex-col gap-3 rounded-[22px] p-6">
            <h2 className="text-[20px] leading-[1.25] font-bold">
              <a href={`https://github.com/${c.repo}`} className={link}>
                {c.repo}
              </a>
            </h2>
            <p className="text-[15px] leading-[1.6] text-fg-muted">
              Commit{" "}
              <a href={commitUrl(c)} className="font-mono text-[13px] text-fg">
                {c.commit.slice(0, 12)}
              </a>{" "}
              · runtime {c.runtime}
            </p>
            <a href={proofUrl(c.requestId)} aria-label={`Proof of the ${c.repo} check`}>
              {/* eslint-disable-next-line @next/next/no-img-element */}
              <img src={badgeUrl(c.requestId)} alt="ARL check badge" height={20} />
            </a>
          </li>
        ))}
      </ul>

      <FactList
        title="What this means"
        items={[
          "These checks were started by the ARL team through the public queue. The projects did not ask for them, and listing a project here implies no endorsement in either direction.",
          "A check covers one commit: the validators checked it out, installed the locked dependencies without running install scripts, ran the project's own test command and voted. Later commits are not covered.",
          "Maintainers who want the badge in their README, or want a project removed, can write to team@arlcoin.io.",
        ]}
      />

      <p className="text-[15px] leading-[1.6] text-fg-muted">
        Run the same check on your own repository at{" "}
        <Link href="/verify" className={link}>
          /verify
        </Link>
        .
      </p>
    </PageShell>
  );
}
