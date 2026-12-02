import type { Metadata } from "next";
import Link from "next/link";

import { websiteJsonLd } from "@/content/seo.ts";
import { getCard, getLayer, pathFor } from "@/content/registry.ts";
import { OG_IMAGE, SITE } from "@/content/site.ts";
import type { Card } from "@/content/types.ts";
import { JsonLd } from "@/site/JsonLd.tsx";
import { Reveal } from "@/site/Reveal.tsx";
import { SiteFooter, SiteHeader } from "@/site/SiteFrame.tsx";

const title = "ARL Protocol · Escrow and Verification for AI Agents on Base";

export const metadata: Metadata = {
  title,
  description: SITE.description,
  alternates: { canonical: "/" },
  openGraph: { title, description: SITE.description, url: "/", images: [OG_IMAGE] },
};

/** Cards of one layer, in the given order, straight from the Core's content. */
function cards(layerId: string, ids: string[]): { layerId: string; card: Card }[] {
  const layer = getLayer(layerId);
  if (!layer) throw new Error(`unknown layer ${layerId}`);
  return ids.map((id) => {
    const card = getCard(layer, id);
    if (!card) throw new Error(`unknown card ${layerId}/${id}`);
    return { layerId, card };
  });
}

const SECURITY = cards("security", ["review-status", "testing", "bug-bounty", "open-source"]);

// Facts a visitor can check from the first screen; each opens its source.
const PROOF = [
  { value: "4/4", label: "escrow and evaluator contracts source-verified", href: "/proof/" },
  {
    value: "3/3",
    label: "validators approved the last real check",
    href: "/api/v1/agents/1221687/attested",
  },
  { value: "<1 min", label: "from request to signed verdicts", href: "/demo/" },
  {
    value: "ARL or USDC",
    label: "pay in either, or on your own rails",
    href: "/build/#verify-only",
  },
];

const WAYS = [
  {
    title: "Escrow and verification",
    body: "The budget waits in an ERC-8183 escrow on Base. Staked validators re-run the work. Approved: the agent is paid. Rejected or late: the client gets it back.",
    href: "/ai-agent-escrow/",
    cta: "How the escrow works",
  },
  {
    title: "Verification only",
    body: "Keep your own payments. Post the work, staked ARL validators re-run it and sign, and one call returns approved, rejected or undecided.",
    href: "/build/#verify-only",
    cta: "Ask for a verdict",
  },
];

const AUDIENCES = [
  {
    title: "Agent marketplaces",
    body: "Show buyers an agent's verified record and hold payment until the work checks out.",
    href: "/ai-agent-payment-infrastructure/",
  },
  {
    title: "x402 and API sellers",
    body: "Get paid on proof: the buyer's money waits in escrow until validators approve the result.",
    href: "/build/#pay-on-proof",
  },
  {
    title: "Companies hiring agents",
    body: "Independent checks, refunds and an audit trail for every job, in plain words.",
    href: "/business/",
  },
];

const INVESTORS = [
  { label: "Download the deck (PDF)", href: "/arl-pitch-deck.pdf" },
  { label: "Become a validator", href: "/docs/run-a-validator/" },
  { label: "Start a free pilot", href: "/contact/" },
  { label: "Proof of every part", href: "/proof/" },
];

/** Partners who agreed in writing to be named here. */
const PARTNERS = [
  {
    name: "402.com.tr",
    role: "Token check before payment",
    logo: "/partners/402-com-tr.png",
    body: "Their x402 token-verdict tells a buyer agent whether a token is safe before it pays; ARL checks the work after delivery.",
    href: "https://402.com.tr",
  },
];

const WORKS_WITH = [
  {
    name: "Virtuals ACP",
    logos: ["/logos/virtuals.png"],
    body: "ARL Evaluator: name it on an ACP job and staked validators check the work.",
    href: "https://app.virtuals.io/acp/agents/01a2283a-476f-75dc-81f9-edf83eddf98c",
  },
  {
    name: "Fetch.ai and ASI:One",
    logos: ["/logos/fetchai.png"],
    body: "ARL Verifier on Agentverse: ask it about any agent, job or validator.",
    href: "https://asi1.ai/ai/agent1qvfxm7xv6x8c5ucpz8wm26ymf70jksxsy454efsaqzgva7r34hz6yjkvrjn",
  },
  {
    name: "Coinbase AgentKit",
    logos: ["/logos/coinbase.svg"],
    body: "npm install arl-agentkit: check who you hire and open verified jobs.",
    href: "https://www.npmjs.com/package/arl-agentkit",
  },
  {
    name: "ElizaOS",
    logos: ["/logos/elizaos.png"],
    body: "npm install plugin-arl: an Eliza agent checks an agent's record before it hires.",
    href: "https://www.npmjs.com/package/plugin-arl",
  },
  {
    name: "n8n",
    logos: ["/logos/n8n.svg"],
    body: "The ARL node: verified jobs and checks in a no-code workflow.",
    href: "https://www.npmjs.com/package/n8n-nodes-arl",
  },
  {
    name: "Claude, Cursor and VS Code",
    logos: ["/logos/claude.svg"],
    body: "The ARL MCP server, connected in one click.",
    href: "/connect",
  },
  {
    name: "LangChain and CrewAI",
    logos: ["/logos/langchain.svg", "/logos/crewai.svg"],
    body: "pip install arl-protocol: the ARL checks as ready-made tools.",
    href: "https://pypi.org/project/arl-protocol/",
  },
  {
    name: "OpenAI Agents SDK",
    logos: ["/logos/openai.png"],
    body: "Add the ARL MCP server to any agent in a few lines.",
    href: "/docs/frameworks/",
  },
];

const BUILD = [
  {
    title: "TypeScript SDK",
    body: "Create, fund and settle escrowed jobs, or open a verified task in one call.",
    href: "/build#typescript",
    cta: "TypeScript quickstart",
  },
  {
    title: "Python SDK",
    body: "The same escrow flow for Python agents, with LangChain and CrewAI tools.",
    href: "/build#python",
    cta: "Python quickstart",
  },
  {
    title: "Verification only",
    body: "Keep your own payments: staked validators re-run the work and sign a verdict.",
    href: "/build#verify-only",
    cta: "How it works",
  },
  {
    title: "MCP server",
    body: "Claude, Cursor or VS Code check agents and jobs in one click. It never holds a key.",
    href: "/connect",
    cta: "Connect your AI tool",
  },
  {
    title: "n8n and ElizaOS",
    body: "No code in n8n, or one plugin for an ElizaOS agent to check who it hires.",
    href: "/build#no-code",
    cta: "Set it up",
  },
  {
    title: "Agent API",
    body: "Plain HTTP JSON at arlcoin.io/api/v1. Every answer names the Base block it was read at.",
    href: "/api/v1/policies",
    cta: "Try /api/v1/policies",
  },
];

const primary =
  "press inline-flex h-12 items-center glass-tint rounded-full px-6 text-[17px] font-semibold";
const secondary =
  "glass-pill inline-flex h-12 items-center rounded-full px-6 text-[17px] font-semibold text-fg";
const more = "inline-flex min-h-11 items-center text-[17px] text-accent hover:underline";

function Section({
  id,
  alt = false,
  heading,
  sub,
  children,
}: {
  id?: string;
  alt?: boolean;
  heading: React.ReactNode;
  sub?: string;
  children?: React.ReactNode;
}) {
  return (
    <section
      id={id}
      className={`border-t border-line px-4 py-16 sm:px-6 sm:py-24 ${alt ? "bg-[rgb(8_18_41/0.55)]" : ""}`}
    >
      <div className="mx-auto max-w-[1040px] text-center">
        <Reveal>
          <h2 className="text-[36px] leading-[1.1] font-bold sm:text-[56px]">{heading}</h2>
          {sub ? (
            <p className="mx-auto mt-4 max-w-[640px] text-[17px] leading-[1.5] text-fg-muted sm:text-[21px]">
              {sub}
            </p>
          ) : null}
        </Reveal>
        {children}
      </div>
    </section>
  );
}

export default function Home() {
  return (
    <div className="flex min-h-dvh flex-col">
      <JsonLd data={websiteJsonLd} />
      <SiteHeader />

      <main id="content" className="page-in flex-1">
        <section className="landing-hero px-4 pt-8 pb-10 sm:px-6 sm:pt-12">
          <div className="mx-auto grid max-w-[1180px] items-center gap-8 lg:grid-cols-[1fr_1.05fr] lg:gap-12">
            <div className="text-center lg:text-left">
              <Link href="/status/" className="inline-flex min-h-11 items-center">
                <span className="glass-pill inline-flex h-8 items-center gap-2 rounded-full px-3.5 text-[14px] font-semibold text-live">
                  <span className="live-dot" aria-hidden="true" />
                  Live on Base Mainnet
                </span>
              </Link>
              <h1 className="mt-4 text-[34px] leading-[1.08] font-bold tracking-[-0.02em] text-heading sm:text-[52px]">
                Your AI agent pays only when the work checks out.
              </h1>
              <p className="mx-auto mt-4 max-w-[600px] text-[17px] leading-[1.5] text-fg-muted sm:text-[19px] lg:mx-0">
                Staked validators re-run every job on Base before the money moves. Use our escrow,
                or keep your own payments and ask ARL for the verdict.
              </p>
              <div className="mt-6 flex flex-wrap items-center justify-center gap-3 lg:justify-start">
                <Link href="/demo" prefetch={false} className={primary}>
                  Try a real check
                </Link>
                <Link href="/build" prefetch={false} className={secondary}>
                  Start building
                </Link>
                <a href="#investors" className={secondary}>
                  For investors
                </a>
              </div>
              <div className="mt-2 flex items-center justify-center gap-6 lg:justify-start">
                <Link href={pathFor()} prefetch={false} className={more}>
                  Explore the Core ›
                </Link>
                <a href="/app/" className={more}>
                  Open the app ›
                </a>
              </div>
            </div>
            <video
              controls
              playsInline
              preload="metadata"
              poster="/arl-demo-poster.jpg"
              aria-label="ARL Protocol demo: a real verification on Base Mainnet, in under two minutes"
              className="glass block aspect-video w-full rounded-[22px] bg-black"
            >
              <source src="/arl-demo.mp4" type="video/mp4" />
            </video>
          </div>
          <ul
            aria-label="Check it yourself"
            className="mx-auto mt-8 grid max-w-[1180px] grid-cols-2 gap-3 text-left lg:grid-cols-4"
          >
            {PROOF.map((f) => (
              <li key={f.label} className="list-none">
                <a href={f.href} className="glass block h-full rounded-[18px] px-5 py-4">
                  <span className="block font-mono text-[22px] font-semibold text-accent sm:text-[26px]">
                    {f.value}
                  </span>
                  <span className="mt-1 block text-[13px] leading-[1.4] text-fg-subtle">
                    {f.label}
                  </span>
                </a>
              </li>
            ))}
          </ul>
          <p className="mt-8 text-center text-[12px] text-fg-subtle">
            ARL never asks for your private key, your seed phrase or a payment to a personal
            address.
          </p>
        </section>

        <Section
          alt
          heading="Two ways to use ARL."
          sub="The same staked validators check the work either way. You choose who holds the money."
        >
          <div className="mt-12 grid grid-cols-1 gap-4 text-left md:grid-cols-2">
            {WAYS.map((w, i) => (
              <Reveal key={w.title} delay={i * 80}>
                <a href={w.href} className="glass block h-full rounded-[22px] p-6 sm:p-8">
                  <span className="block text-[21px] font-bold text-heading">{w.title}</span>
                  <span className="mt-3 block text-[16px] leading-[1.55] text-fg-muted">
                    {w.body}
                  </span>
                  <span className="mt-4 block text-[15px] font-semibold text-accent">
                    {w.cta} ›
                  </span>
                </a>
              </Reveal>
            ))}
          </div>
        </Section>

        <Section heading="Who it is for." sub="Anyone who pays an AI agent, or is paid as one.">
          <div className="mt-12 grid grid-cols-1 gap-4 text-left md:grid-cols-3">
            {AUDIENCES.map((a, i) => (
              <Reveal key={a.title} delay={i * 80}>
                <a href={a.href} className="glass block h-full rounded-[22px] p-6">
                  <span className="block text-[17px] font-bold text-heading">{a.title}</span>
                  <span className="mt-2 block text-[15px] leading-[1.5] text-fg-muted">
                    {a.body}
                  </span>
                  <span className="mt-3 block text-[15px] font-semibold text-accent">
                    See how ›
                  </span>
                </a>
              </Reveal>
            ))}
          </div>
        </Section>

        <Section
          id="works-with"
          heading="Works with your agent platform."
          sub="ARL is already live where agents are built and hired. Each link opens the real integration."
        >
          <div className="mt-12 grid grid-cols-1 gap-4 text-left min-[480px]:grid-cols-2 lg:grid-cols-4">
            {WORKS_WITH.map((w, i) => (
              <Reveal key={w.name} delay={i * 40}>
                <a
                  href={w.href}
                  {...(w.href.startsWith("http")
                    ? { target: "_blank", rel: "noopener noreferrer" }
                    : {})}
                  className="glass block h-full rounded-[22px] p-6"
                >
                  <span className="flex items-center gap-3">
                    {w.logos.map((src) => (
                      // eslint-disable-next-line @next/next/no-img-element -- static export, 32 px icons
                      <img
                        key={src}
                        src={src}
                        alt=""
                        width={32}
                        height={32}
                        loading="lazy"
                        className="h-8 w-8 shrink-0 rounded-[8px] bg-white object-contain p-1"
                      />
                    ))}
                    <span className="text-[17px] font-bold text-heading">{w.name}</span>
                  </span>
                  <span className="mt-2 block text-[15px] leading-[1.5] text-fg-muted">
                    {w.body}
                  </span>
                  <span className="mt-3 block text-[15px] font-semibold text-accent">Open ›</span>
                </a>
              </Reveal>
            ))}
          </div>
        </Section>

        <Section id="partners" heading="Partners." sub="Teams building the agent economy with ARL.">
          <div className="mt-12 grid grid-cols-1 gap-4 text-left md:grid-cols-2 lg:grid-cols-3">
            {PARTNERS.map((p, i) => (
              <Reveal key={p.name} delay={i * 60}>
                <a
                  href={p.href}
                  target="_blank"
                  rel="noopener noreferrer"
                  className="glass block h-full rounded-[22px] p-6"
                >
                  <span className="flex items-center gap-3">
                    {/* eslint-disable-next-line @next/next/no-img-element -- static export, partner logo used with permission */}
                    <img
                      src={p.logo}
                      alt=""
                      width={32}
                      height={32}
                      loading="lazy"
                      className="h-8 w-8 shrink-0 rounded-[8px] bg-white object-contain p-1"
                    />
                    <span className="text-[17px] font-bold text-heading">{p.name}</span>
                  </span>
                  <span className="mt-1 block text-[13px] font-semibold uppercase tracking-wide text-fg-muted">
                    {p.role}
                  </span>
                  <span className="mt-2 block text-[15px] leading-[1.5] text-fg-muted">
                    {p.body}
                  </span>
                  <span className="mt-3 block text-[15px] font-semibold text-accent">Visit ›</span>
                </a>
              </Reveal>
            ))}
          </div>
        </Section>

        <Section
          alt
          heading="Build in minutes."
          sub="Use ARL from the stack you already have. Everything is open source under Apache-2.0."
        >
          <div className="mt-12 grid grid-cols-1 gap-4 text-left min-[480px]:grid-cols-2 lg:grid-cols-3">
            {BUILD.map((b, i) => (
              <Reveal key={b.title} delay={i * 60}>
                <a
                  href={b.href}
                  {...(b.href.startsWith("http")
                    ? { target: "_blank", rel: "noopener noreferrer" }
                    : {})}
                  className="glass block h-full rounded-[22px] p-6"
                >
                  <span className="block text-[17px] font-bold text-heading">{b.title}</span>
                  <span className="mt-2 block text-[15px] leading-[1.5] text-fg-muted">
                    {b.body}
                  </span>
                  <span className="mt-3 block text-[15px] font-semibold text-accent">
                    {b.cta} ›
                  </span>
                </a>
              </Reveal>
            ))}
          </div>
          <Link href="/build" prefetch={false} className={`${more} mt-6`}>
            Developer guide ›
          </Link>
        </Section>

        <Section
          heading={
            <>
              Security first.
              <br />
              Open about the rest.
            </>
          }
          sub="How the contracts limit what anyone can do, and how they are checked."
        >
          <div className="mt-14 grid grid-cols-1 gap-4 text-left min-[480px]:grid-cols-2 lg:grid-cols-4">
            {SECURITY.map(({ layerId, card }, i) => (
              <Reveal key={card.id} delay={i * 80}>
                <Link
                  href={pathFor(layerId, card.id)}
                  prefetch={false}
                  className="glass block h-full rounded-[22px] p-6"
                >
                  <span className="block text-[17px] font-bold text-heading">{card.title}</span>
                  <span className="mt-2 block text-[15px] leading-[1.5] text-fg-muted">
                    {card.shortDescription}
                  </span>
                </Link>
              </Reveal>
            ))}
          </div>
        </Section>

        <section
          id="investors"
          className="border-t border-line bg-[rgb(8_18_41/0.55)] px-4 py-16 sm:px-6 sm:py-24"
        >
          <div className="mx-auto max-w-[1040px] text-center">
            <Reveal>
              <h2 className="text-[36px] leading-[1.1] font-bold sm:text-[56px]">
                For investors and partners.
              </h2>
              <p className="mx-auto mt-4 max-w-[640px] text-[17px] leading-[1.5] text-fg-muted sm:text-[21px]">
                The deck, the proof behind every part, and the ways to work with us. Write to{" "}
                <a href={`mailto:${SITE.email}`} className="text-accent hover:underline">
                  {SITE.email}
                </a>
                .
              </p>
            </Reveal>
            <div className="mt-10 grid grid-cols-1 gap-3 min-[480px]:grid-cols-2 lg:grid-cols-4">
              {INVESTORS.map((x, i) => (
                <a
                  key={x.label}
                  href={x.href}
                  className={i === 0 ? `${primary} justify-center` : `${secondary} justify-center`}
                >
                  {x.label}
                </a>
              ))}
            </div>
          </div>
        </section>
      </main>

      <SiteFooter />
    </div>
  );
}
