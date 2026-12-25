import type { Metadata } from "next";
import Link from "next/link";

import data from "@/content/base-sellers.json";
import { breadcrumbJsonLd } from "@/content/seo.ts";
import { OG_IMAGE } from "@/content/site.ts";
import { JsonLd } from "@/site/JsonLd.tsx";
import { FactList, PageShell } from "@/site/PageShell.tsx";

const title = "x402 Services on Base, Checked · ARL Protocol";
const description =
  "The most used x402 services on Base, checked live: does each ask for payment on Base, to which wallet, and does that wallet have a verified ARL record.";

export const metadata: Metadata = {
  title,
  description,
  alternates: { canonical: "/sellers" },
  openGraph: { title, description, url: "/sellers", images: [OG_IMAGE] },
};

interface Seller {
  name: string;
  domain: string;
  calls30d: number;
  live: boolean;
  payTo: string | null;
  arl: { agentId: string; scoreBps: number | null } | null;
}

/** Written by scripts/base-seller-index.mjs. */
const index = data as { checkedAt: string; sellers: Seller[] };

const link = "text-accent underline underline-offset-4 [overflow-wrap:anywhere]";
const short = (a: string) => `${a.slice(0, 6)}…${a.slice(-4)}`;
const num = new Intl.NumberFormat("en-US");

export default function SellersPage() {
  const live = index.sellers.filter((s) => s.live).length;
  return (
    <PageShell
      eyebrow="x402 on Base"
      title="x402 services on Base, checked"
      lead={`The ${String(index.sellers.length)} most used x402 services that settle on Base, from Agentic.Market's public list, ordered by paid calls in the last 30 days. On ${index.checkedAt} ARL sent each one a single unpaid request, read the payment it asked for, and looked the receiving wallet up on ARL. ${String(live)} answered with a valid payment request on Base.`}
      wide
    >
      <JsonLd data={breadcrumbJsonLd([["x402 services on Base", "/sellers"]])} />

      <p className="text-[16px] leading-[1.6] text-fg-muted">
        All services in Coinbase&apos;s directory, measured:{" "}
        <Link href="/x402-report" className={link}>
          the x402 Report, December 2026
        </Link>
        .
      </p>

      <div className="overflow-x-auto">
        <table className="w-full text-left text-[14px]" data-testid="seller-index">
          <thead className="text-[12px] text-fg-muted">
            <tr>
              <th className="py-2 pr-4 font-semibold">#</th>
              <th className="py-2 pr-4 font-semibold">Service</th>
              <th className="py-2 pr-4 font-semibold">Paid calls, 30 days</th>
              <th className="py-2 pr-4 font-semibold">Asks for payment on Base</th>
              <th className="py-2 pr-4 font-semibold">Pays to</th>
              <th className="py-2 font-semibold">ARL record</th>
            </tr>
          </thead>
          <tbody>
            {index.sellers.map((s, i) => (
              <tr key={s.domain} className="border-t border-line">
                <td className="py-2 pr-4 text-fg-muted">{i + 1}</td>
                <td className="py-2 pr-4 [overflow-wrap:anywhere]">
                  {s.name}
                  {s.name !== s.domain && (
                    <span className="block text-[12px] text-fg-muted">{s.domain}</span>
                  )}
                </td>
                <td className="py-2 pr-4">{num.format(s.calls30d)}</td>
                <td className="py-2 pr-4">{s.live ? "Yes" : "No answer"}</td>
                <td className="py-2 pr-4 font-mono text-[12px]">
                  {s.payTo ? (
                    <a
                      href={`https://basescan.org/address/${s.payTo}`}
                      className={link}
                      rel="noopener noreferrer"
                      target="_blank"
                    >
                      {short(s.payTo)}
                    </a>
                  ) : (
                    "—"
                  )}
                </td>
                <td className="py-2">
                  {s.arl ? (
                    <Link href={`/agent/?id=${s.arl.agentId}`} prefetch={false} className={link}>
                      {s.arl.scoreBps === null
                        ? "Registered"
                        : `Score ${(s.arl.scoreBps / 100).toFixed(0)}%`}
                    </Link>
                  ) : (
                    <Link href="#get-verified" className={link}>
                      Not yet
                    </Link>
                  )}
                </td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>

      <div id="get-verified">
        <FactList
          title="How a service gets a verified ARL record"
          items={[
            "Register the wallet your service is paid to as an agent in the ERC-8004 registry on Base.",
            "Take one paid job through ARL: a client funds it, you deliver, staked validators re-check the work and sign the result on Base.",
            "From then on, agents that use the ARL payment guard see your verified score before they pay you, and this page shows it.",
            <>
              Start with the{" "}
              <Link href="/build" prefetch={false} className={link}>
                developer quickstart
              </Link>{" "}
              or write to team@arlcoin.io and we run the first verified job with you.
            </>,
          ]}
        />
      </div>
    </PageShell>
  );
}
