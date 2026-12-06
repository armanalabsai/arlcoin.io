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

type EcoItem = { name: string; logo?: string; href: string };

/**
 * The ecosystem panels. "Partners" lists only teams that agreed in writing to be named. "Pilots"
 * lists teams running a first joint flow, named with their written approval and not described as
 * partners. The other panels are integrations ARL ships, frameworks it works with and what it is
 * built on, none of which implies a partnership.
 */
const ECOSYSTEM: { title: string; sub: string; items: EcoItem[] }[] = [
  {
    title: "Strategic Partners",
    sub: "Official partners building the ARL ecosystem, by written agreement.",
    items: [
      { name: "402.com.tr", logo: "/partners/402-com-tr.png", href: "https://402.com.tr" },
      { name: "Tereno", logo: "/partners/tereno.png", href: "https://tereno.xyz" },
      {
        name: "Liquid Logic X",
        logo: "/partners/liquid-logic-x.png",
        href: "https://liquidlogicx.com",
      },
      { name: "Fizzl", href: "https://fizzl.eu" },
    ],
  },
  {
    title: "Pilots",
    sub: "Teams running a first joint flow with ARL.",
    items: [
      { name: "Proof Rail", logo: "/partners/proof-rail.png", href: "https://proofrail.me" },
      { name: "EpochRail", logo: "/partners/epochrail.png", href: "https://epochrail.com" },
      { name: "Agent Record (LLPRO)", href: "https://llpro.ai" },
    ],
  },
  {
    title: "Ecosystem Integrations",
    sub: "Platforms and services that work with ARL today.",
    items: [
      {
        name: "Virtuals ACP",
        logo: "/logos/virtuals.png",
        href: "https://app.virtuals.io/acp/agents/01a2283a-476f-75dc-81f9-edf83eddf98c",
      },
      {
        name: "Fetch.ai",
        logo: "/logos/fetchai.png",
        href: "https://asi1.ai/ai/agent1qvfxm7xv6x8c5ucpz8wm26ymf70jksxsy454efsaqzgva7r34hz6yjkvrjn",
      },
      { name: "x402 Bazaar", logo: "/logos/coinbase.svg", href: "/docs/frameworks/" },
      { name: "n8n", logo: "/logos/n8n.svg", href: "https://www.npmjs.com/package/n8n-nodes-arl" },
      {
        name: "agent-tools.cloud",
        href: "https://agent-tools.cloud/mcp/servers/arl-protocol-arlcoin-io",
      },
      { name: "DYOE Way", href: "https://agents.dyoeway.org" },
      { name: "AIPayGen", href: "https://aipaygen.com" },
    ],
  },
  {
    title: "Technology Stack",
    sub: "Agent frameworks ARL ships packages and guides for.",
    items: [
      {
        name: "AgentKit",
        logo: "/logos/coinbase.svg",
        href: "https://www.npmjs.com/package/arl-agentkit",
      },
      {
        name: "ElizaOS",
        logo: "/logos/elizaos.png",
        href: "https://www.npmjs.com/package/plugin-arl",
      },
      {
        name: "LangChain",
        logo: "/logos/langchain.svg",
        href: "https://pypi.org/project/arl-protocol/",
      },
      { name: "CrewAI", logo: "/logos/crewai.svg", href: "https://pypi.org/project/arl-protocol/" },
      { name: "OpenAI Agents", logo: "/logos/openai.png", href: "/docs/frameworks/" },
      { name: "Claude (MCP)", logo: "/logos/claude.svg", href: "/connect" },
    ],
  },
  {
    title: "Infrastructure",
    sub: "The chain and open standards ARL is built on.",
    items: [
      { name: "Base", href: "https://base.org" },
      { name: "ERC-8004", href: "https://eips.ethereum.org/EIPS/eip-8004" },
      { name: "x402", href: "https://www.x402.org" },
      { name: "Safe", href: "https://safe.global" },
    ],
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

const VERIFY_STEPS = [
  {
    title: "Point at the work",
    body: "Paste the repository and the commit your assistant says is finished, or a CSV file and the figure it reported.",
  },
  {
    title: "Validators re-run it",
    body: "Independent validators with ARL at stake take that exact code or file and re-run the check in an isolated container.",
  },
  {
    title: "Get a proof you can share",
    body: "Each validator signs what it got. The result has its own public page, and anyone can open it and check the signatures.",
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
                ARL is the layer that ties an x402 payment to verified delivery. Staked validators
                re-run every job on Base before the money moves. Use our escrow, or keep your own
                payments and ask ARL for the verdict.
              </p>
              <div className="mt-6 flex flex-wrap items-center justify-center gap-3 lg:justify-start">
                <Link href="/verify" prefetch={false} className={primary}>
                  Verify AI-written code
                </Link>
                <Link href="/demo" prefetch={false} className={secondary}>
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
          id="verify"
          heading="Did the AI really finish the job?"
          sub="Your assistant says the tests pass, or the total is right. Before you hand that work to a client, a maintainer or a buyer, have the claim checked in one click and send them a proof anyone can open."
        >
          <ol className="mt-12 grid grid-cols-1 gap-4 text-left md:grid-cols-3">
            {VERIFY_STEPS.map((s, i) => (
              <li key={s.title} className="list-none">
                <Reveal delay={i * 80}>
                  <div className="glass h-full rounded-[22px] p-6">
                    <span className="block font-mono text-[15px] font-semibold text-accent">
                      {i + 1}
                    </span>
                    <span className="mt-2 block text-[19px] font-bold text-heading">{s.title}</span>
                    <span className="mt-2 block text-[15px] leading-[1.55] text-fg-muted">
                      {s.body}
                    </span>
                  </div>
                </Reveal>
              </li>
            ))}
          </ol>
          <Reveal delay={240}>
            <div className="mt-8 flex flex-wrap items-center justify-center gap-3">
              <Link href="/verify" prefetch={false} className={primary}>
                Verify code now
              </Link>
              <Link href="/connect" prefetch={false} className={more}>
                Use it from ChatGPT, Claude or Cursor ›
              </Link>
              <a
                href="https://github.com/armanalabsai/arlcoin.io/tree/main/actions/verify"
                className={more}
              >
                Add the badge to your GitHub repo ›
              </a>
            </div>
            <p className="mx-auto mt-4 max-w-[640px] text-[14px] leading-[1.5] text-fg-subtle">
              In an assistant, add https://arlcoin.io/mcp as a connector and ask it to verify its
              own work.
            </p>
          </Reveal>
        </Section>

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
          id="ecosystem"
          heading="Our ecosystem."
          sub="Building the infrastructure of trust through collaboration."
        >
          <div className="mt-12 grid grid-cols-1 gap-4 text-left lg:grid-cols-2">
            {ECOSYSTEM.map((g, i) => (
              <Reveal
                key={g.title}
                delay={i * 60}
                className={
                  ECOSYSTEM.length % 2 === 1 && i === ECOSYSTEM.length - 1 ? "lg:col-span-2" : ""
                }
              >
                <div
                  className="glass h-full rounded-[22px] p-6"
                  id={g.title === "Strategic Partners" ? "partners" : undefined}
                >
                  <span className="block text-[19px] font-bold text-heading">{g.title}</span>
                  <span className="mt-1 block text-[14px] text-fg-muted">{g.sub}</span>
                  <div className="mt-5 grid grid-cols-2 gap-3 sm:grid-cols-3">
                    {g.items.map((it) => (
                      <a
                        key={it.name}
                        href={it.href}
                        {...(it.href.startsWith("http")
                          ? { target: "_blank", rel: "noopener noreferrer" }
                          : {})}
                        className="flex min-h-[52px] items-center gap-2 rounded-[14px] border border-white/10 bg-white/5 px-3 py-2 transition hover:border-accent/60"
                      >
                        {it.logo ? (
                          // eslint-disable-next-line @next/next/no-img-element -- static export, 24 px icons
                          <img
                            src={it.logo}
                            alt=""
                            width={24}
                            height={24}
                            loading="lazy"
                            className="h-6 w-6 shrink-0 rounded-[6px] bg-white object-contain p-0.5"
                          />
                        ) : null}
                        <span className="text-[14px] font-semibold text-heading">{it.name}</span>
                      </a>
                    ))}
                  </div>
                </div>
              </Reveal>
            ))}
          </div>
          <Reveal delay={240}>
            <a
              href="/build"
              className="glass mt-4 flex flex-col items-start gap-3 rounded-[22px] p-6 text-left sm:flex-row sm:items-center sm:justify-between"
            >
              <span className="flex items-center gap-3">
                {/* eslint-disable-next-line @next/next/no-img-element -- static export, brand mark */}
                <img src="/arl-logo.svg" alt="" width={36} height={36} className="h-9 w-9" />
                <span className="text-[16px] font-semibold text-heading">
                  Together, we are building a more trusted, autonomous future.
                </span>
              </span>
              <span className="text-[15px] font-semibold text-accent">
                Explore the ARL ecosystem ›
              </span>
            </a>
          </Reveal>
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
