import type { Metadata } from "next";
import Link from "next/link";

import { breadcrumbJsonLd } from "@/content/seo.ts";
import { OG_IMAGE } from "@/content/site.ts";
import report from "@/content/x402-report.json";
import { JsonLd } from "@/site/JsonLd.tsx";
import { FactList, PageShell } from "@/site/PageShell.tsx";

const num = new Intl.NumberFormat("en-US");
const n = (value: number) => num.format(value);
const percent = (part: number, whole: number) => `${String(Math.round((part / whole) * 100))}%`;
const date = new Intl.DateTimeFormat("en-GB", { dateStyle: "long", timeZone: "UTC" }).format(
  new Date(report.readAt),
);

const title = "The x402 Report, December 2026 · ARL Protocol";
const description = `${n(report.services)} paid services for AI agents, each asked once: ${percent(report.answered, report.services)} are open, and ${percent(report.atMostTwoPayers, report.services)} had two paying wallets or fewer in 30 days.`;

export const metadata: Metadata = {
  title,
  description,
  alternates: { canonical: "/x402-report" },
  openGraph: { title, description, url: "/x402-report", images: [OG_IMAGE] },
};

const link = "text-accent underline underline-offset-4 [overflow-wrap:anywhere]";

const FIGURES = [
  {
    value: percent(report.answered, report.services),
    text: `of the services are open: ${n(report.answered)} of ${n(report.services)} answered with a payment request on Base.`,
  },
  {
    value: percent(report.atMostTwoPayers, report.services),
    text: `had no endpoint with more than two paying wallets in 30 days. ${n(report.tenPayersOrMore)} services had an endpoint with ten or more.`,
  },
  {
    value: `${String(report.topShare.one)}%`,
    text: `of all paid calls went to one service. The ten busiest took ${String(report.topShare.ten)}%.`,
  },
  {
    value: n(report.priceDiffers),
    text: `services asked for another price than the directory shows, and ${n(report.walletDiffers)} for payment to another wallet.`,
  },
];

const SHARES = [
  ["The busiest service", report.topShare.one],
  ["The ten busiest", report.topShare.ten],
  ["The hundred busiest", report.topShare.hundred],
] as const;

export default function X402ReportPage() {
  return (
    <PageShell
      eyebrow="The x402 Report · December 2026"
      title="The shops for AI agents are open. The buyers are few."
      lead={`x402 lets a program pay for a web service by itself. On ${date} we sent one unpaid request to every service on Base in Coinbase's public x402 directory and compared the answer with the listing.`}
      wide
    >
      <JsonLd data={breadcrumbJsonLd([["The x402 Report", "/x402-report"]])} />

      <dl className="grid gap-4 sm:grid-cols-2" data-testid="x402-figures">
        {FIGURES.map((f) => (
          <div key={f.text} className="glass flex flex-col gap-2 rounded-[22px] p-6">
            <dt className="order-2 text-[15px] leading-[1.5] text-fg-muted">{f.text}</dt>
            <dd className="text-[44px] leading-none font-bold">{f.value}</dd>
          </div>
        ))}
      </dl>

      <section className="flex flex-col gap-4">
        <h2 className="text-[24px] font-bold">Where the paid calls go</h2>
        <p className="text-[16px] leading-[1.6] text-fg-muted">
          The directory reports {n(report.calls30d)} paid calls in the last 30 days. Half of the
          services had {n(report.medianCalls)} or fewer.
        </p>
        <ul className="flex flex-col gap-3">
          {SHARES.map(([label, share]) => (
            <li key={label} className="flex flex-col gap-1.5 text-[14px]">
              <span className="flex justify-between gap-4">
                <span>{label}</span>
                <span className="font-mono">{share}%</span>
              </span>
              <span aria-hidden="true" className="h-2 overflow-hidden rounded-full bg-line">
                <span
                  className="block h-full rounded-full bg-accent"
                  style={{ width: `${String(share)}%` }}
                />
              </span>
            </li>
          ))}
        </ul>
      </section>

      <section className="flex flex-col gap-4">
        <h2 className="text-[24px] font-bold">The listed price is not always the price</h2>
        <p className="text-[16px] leading-[1.6] text-fg-muted">
          {n(report.priceDiffers)} services asked for an amount the directory does not show.{" "}
          {n(report.priceDiffersLargestWallet)} of them are paid to one wallet, so most of this is
          one seller. {n(report.walletDiffers)} services asked for payment to a wallet the directory
          does not show. Either can have a plain reason, such as a listing that is older than the
          service. For a buying agent the lesson is the same: decide on the payment request itself,
          not on the listing.
        </p>
      </section>

      <FactList
        title="What a buying agent can do before it pays"
        items={[
          "Set its own highest price for a call, and sign nothing above it.",
          "Read the amount, the token and the receiving wallet from the live payment request.",
          "Look up whether the receiving wallet has a record of finished work.",
          <>
            ARL&apos;s payment guard does these checks in one call, before the wallet signs:{" "}
            <Link href="/build" prefetch={false} className={link}>
              developer quickstart
            </Link>
            .
          </>,
        ]}
      />

      <FactList
        title="How we measured"
        items={[
          `Source: Coinbase's public x402 discovery list, ${n(report.endpoints)} endpoints that settle on Base. A service is one host name.`,
          "Calls and paying wallets are the directory's own figures for the last 30 days. Payments that do not reach the directory are not in them.",
          "Each service got one unpaid request, to its busiest endpoint. It counts as open when it answered HTTP 402 with a payment option on Base. A service that wants valid input first, or was down at that moment, counts as not open.",
          "Where the price or the wallet differed, we asked twice more with the directory's own example input. Only a difference in both answers is counted.",
          "No payment was made, and no service is named.",
          <>
            The script and the figures are open:{" "}
            <a
              href="https://github.com/armanalabsai/arlcoin.io/blob/main/scripts/x402-report.mjs"
              className={link}
              rel="noopener noreferrer"
              target="_blank"
            >
              x402-report.mjs
            </a>
            . You may quote the figures with a link to this page. Questions: team@arlcoin.io.
          </>,
        ]}
      />
    </PageShell>
  );
}
