import type { Metadata } from "next";
import Link from "next/link";

import { OG_IMAGE, SITE } from "@/content/site.ts";
import { FactList, PageShell } from "@/site/PageShell.tsx";

const title = "Pricing: One Cent per Verified Record · ARL Protocol";
const description =
  "One cent per verified record for orders, parcels and shipments, the first 1,000 a month free; one percent on agent jobs; 20% less in ARL.";

export const metadata: Metadata = {
  title,
  description,
  alternates: { canonical: "/pricing" },
  openGraph: { title, description, url: "/pricing", images: [OG_IMAGE] },
};

const link = "text-accent underline underline-offset-4";

const PRICES = [
  {
    name: "Orders, parcels and shipments",
    price: "$0.01",
    unit: "per verified record",
    arl: "or $0.008 worth of ARL",
    text: "Each order, parcel or shipment whose signed steps ARL checks: who handed what to whom, and where pieces, weight or condition changed. Volume prices at very high volume.",
    href: "/logistics-proof",
    more: "Logistics proof",
  },
  {
    name: "AI agent jobs",
    price: "1%",
    unit: "of the job's value, at least $0.05",
    arl: "or 0.8% in ARL, at least $0.04",
    text: "Staked validators re-run what the agent did and sign the result. For agent networks and marketplaces that pay agents.",
    href: "/verify-ai-agent-output",
    more: "Verify AI work",
  },
  {
    name: "Large payments in escrow",
    price: "1%",
    unit: "of the amount held",
    arl: "or 0.8% in ARL",
    text: "When the money should wait until the proof passes. For everything else, keep your own payments and use the proof.",
    href: "/ai-agent-escrow",
    more: "Escrow",
  },
];

export default function PricingPage() {
  return (
    <PageShell
      eyebrow="Pricing"
      title="One cent per record. One percent on agent jobs."
      lead="You pay for what is verified, nothing else: no subscription, no setup fee. Pay in USDC or in ARL, whichever you prefer; paying in ARL costs 20% less. Payments go to the ARL Treasury on Base."
      wide
    >
      <div className="grid grid-cols-1 gap-4 md:grid-cols-3">
        {PRICES.map((p) => (
          <section key={p.name} className="glass tone-card flex flex-col gap-3 rounded-[22px] p-6">
            <h2 className="text-[17px] font-bold text-heading">{p.name}</h2>
            <p className="text-[40px] leading-none font-extrabold">
              <span className="text-gold-glow">{p.price}</span>
            </p>
            <p className="text-[14px] font-semibold text-accent">{p.unit}</p>
            <p className="text-[14px] text-live">{p.arl}</p>
            <p className="text-[15px] leading-[1.55] text-fg-muted">{p.text}</p>
            <Link href={p.href} prefetch={false} className={`${link} mt-auto text-[15px]`}>
              {p.more} ›
            </Link>
          </section>
        ))}
      </div>
      <FactList
        title="How paying works"
        items={[
          "Every account checks its first 1,000 records each month free. Ask for a free key at the address below.",
          "Pay once a month: one invoice, in USDC or ARL, for the records above the free 1,000. Or pay per check, as below, with no account at all.",
          "Our first partners keep today's price for 12 months.",
          <>
            5% of every fee goes to the validators who checked the work, in proportion to the
            verdicts each signed, paid monthly in ARL. The month so far is public at{" "}
            <a href="/api/v1/validators/rewards" className={link}>
              /api/v1/validators/rewards
            </a>
            .
          </>,
          "The first two partners and the first two pilots check free for six months, in the order they join.",
          <>
            Paid checks run at <code>POST /api/v1/checks/order-proof</code> and{" "}
            <code>POST /api/v1/checks/handover</code>. Without an account, the answer names the
            amount due; transfer it on Base and send the transaction hash with the same request.
          </>,
          "Trying it stays free: the demo, the open-source checker and the AI agent tools on arlcoin.io/mcp cost nothing.",
          <>
            Questions, a key or an invoice: write to{" "}
            <a href={`mailto:${SITE.email}`} className={link}>
              {SITE.email}
            </a>
            .
          </>,
        ]}
      />
    </PageShell>
  );
}
