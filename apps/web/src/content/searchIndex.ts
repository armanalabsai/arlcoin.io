// The entries of the site search, built from the site's own content: the pages, the use-case
// pages, the integrations and the docs. Read on the server; the client gets the list as props.
// A new page in solutions.ts, ecosystem.ts or docs.ts is found without touching this file.

import { DOCS, docPath } from "./docs.ts";
import { INTEGRATIONS, ecosystemPath } from "./ecosystem.ts";
import { LAYERS, pathFor } from "./registry.ts";
import type { SearchEntry } from "./search.ts";
import { SOLUTIONS } from "./solutions.ts";

/** Shown before anything is typed, in this order: the things people come to do. */
const ACTIONS: readonly SearchEntry[] = [
  {
    title: "Verify your code",
    href: "/verify",
    hint: "Validators re-run your tests and sign the result",
    group: "Actions",
    keywords: "check test proof code ci github",
  },
  {
    title: "Try a real check",
    href: "/demo",
    hint: "A live verification on Base Mainnet in under a minute",
    group: "Actions",
    keywords: "demo try example job",
  },
  {
    title: "Prove an order or a refund",
    href: "/order-proof",
    hint: "Order Proof: signed records for orders, returns and chargebacks",
    group: "Actions",
    keywords:
      "order refund return chargeback ecommerce e-commerce shop store parcel cargo shipping",
  },
  {
    title: "Prove a cargo handover",
    href: "/logistics-proof",
    hint: "Logistics Proof: signed handovers for air cargo and logistics",
    group: "Actions",
    keywords: "logistics air cargo awb handover shipment freight airline handler forwarder claim",
  },
  {
    title: "Look up an agent, job or wallet",
    href: "/explorer",
    hint: "Trust Explorer: scores, jobs and validators",
    group: "Actions",
    keywords: "search find explorer lookup score",
  },
  {
    title: "Connect your AI tool",
    href: "/connect",
    hint: "MCP for Claude, ChatGPT, Cursor and more",
    group: "Actions",
    keywords: "mcp claude chatgpt cursor install setup server",
  },
  {
    title: "Hire the agent",
    href: "/hire",
    hint: "Pay only for checked work",
    group: "Actions",
    keywords: "hire agent job escrow",
  },
  {
    title: "Run a validator",
    href: "/validator",
    hint: "Stake ARL, check work, earn",
    group: "Actions",
    keywords: "validator stake earn node operator",
  },
];

const PAGES: readonly SearchEntry[] = [
  { title: "Home", href: "/", hint: "ARL Protocol on Base", group: "Pages" },
  {
    title: "Build",
    href: "/build",
    hint: "Add proof checks to your agent: SDK, API, x402",
    group: "Pages",
    keywords: "sdk api developer x402 pay on proof verify only integrate",
  },
  {
    title: "Docs",
    href: "/docs",
    hint: "Guides and API",
    group: "Pages",
    keywords: "documentation guide reference",
  },
  {
    title: "Agent passport",
    href: "/agent",
    hint: "One agent's verified record and badge",
    group: "Pages",
    keywords: "erc-8004 reputation badge score",
  },
  {
    title: "Agents",
    href: "/agents",
    hint: "Hire verified AI agents on Base",
    group: "Pages",
    keywords: "directory marketplace",
  },
  {
    title: "Trust Explorer",
    href: "/explorer",
    hint: "Scores, jobs, validators and the trust graph",
    group: "Pages",
    keywords: "graph network jobs",
  },
  {
    title: "Is the AI right?",
    href: "/check",
    hint: "Check an AI answer",
    group: "Pages",
    keywords: "answer calculation fact check",
  },
  {
    title: "How each kind of work is checked",
    href: "/checks",
    hint: "Code, data, documents and more",
    group: "Pages",
    keywords: "methods kinds checks",
  },
  {
    title: "x402 services on Base",
    href: "/sellers",
    hint: "Paid APIs, checked",
    group: "Pages",
    keywords: "x402 sellers payment api usdc",
  },
  {
    title: "The x402 Report",
    href: "/x402-report",
    hint: "Paid services for AI agents, measured",
    group: "Pages",
    keywords: "x402 report data statistics agents payments december 2026",
  },
  {
    title: "Proof",
    href: "/proof",
    hint: "Verified jobs and contracts on Base Mainnet",
    group: "Pages",
    keywords: "contracts verified basescan evidence",
  },
  {
    title: "For companies",
    href: "/business",
    hint: "ARL for your team",
    group: "Pages",
    keywords: "business enterprise company pilot pricing",
  },
  {
    title: "Pricing",
    href: "/pricing",
    hint: "One cent per order, five cents per cargo piece, 1% on agent jobs, 20% less in ARL",
    group: "Pages",
    keywords: "pricing price fee cost cent per record piece parcel cargo order",
  },
  {
    title: "Open source",
    href: "/open-source",
    hint: "Popular projects, checked",
    group: "Pages",
    keywords: "github repositories tests",
  },
  {
    title: "Education",
    href: "/education",
    hint: "Free for universities",
    group: "Pages",
    keywords: "university academic students teacher lab",
  },
  {
    title: "ARLCAD",
    href: "/arlcad",
    hint: "Free drawing and survey program",
    group: "Pages",
    keywords:
      "cad drawing survey surveyor civil engineer dwg dxf ncz ncn gsi landxml download free viewer open file install windows android total station points",
  },
  {
    title: "ARLCAD drawing proof",
    href: "/arlcad/proof",
    hint: "Prove when a drawing was delivered",
    group: "Pages",
    keywords: "drawing proof delivery record digest hash timestamp survey dwg dxf file unchanged",
  },
  {
    title: "ARLCAD privacy",
    href: "/arlcad/privacy",
    hint: "What leaves your device and what stays",
    group: "Pages",
    keywords: "privacy policy data location tracking analytics cookies account store",
  },
  {
    title: "Network status",
    href: "/status",
    hint: "Validators, contracts and API, live",
    group: "Pages",
    keywords: "uptime health live",
  },
  {
    title: "Token",
    href: "/buy",
    hint: "ARL on Base: contract, liquidity, how to get it",
    group: "Pages",
    keywords: "arl token buy get swap uniswap contract address",
  },
  { title: "Team", href: "/team", hint: "The people building ARL", group: "Pages" },
  { title: "About", href: "/about", hint: "Who we are", group: "Pages" },
  { title: "FAQ", href: "/faq", hint: "Common questions", group: "Pages", keywords: "help" },
  {
    title: "Contact",
    href: "/contact",
    hint: "Write to the team",
    group: "Pages",
    keywords: "email support partnership",
  },
  { title: "Privacy", href: "/privacy", hint: "Privacy policy", group: "Pages" },
  { title: "Terms", href: "/terms", hint: "Terms of use", group: "Pages" },
  ...LAYERS.map((l): SearchEntry => ({
    title: l.title,
    href: pathFor(l.id),
    hint: l.description,
    group: "Pages",
    keywords: l.cards.map((c) => c.title).join(" "),
  })),
];

/** Every entry of the site search, in the order they are shown when they score the same. */
export const SEARCH_INDEX: readonly SearchEntry[] = [
  ...ACTIONS,
  ...PAGES,
  ...SOLUTIONS.map((s): SearchEntry => ({
    title: s.short,
    href: `/${s.slug}`,
    hint: s.heading,
    group: "Use cases",
    keywords: s.keyword,
  })),
  ...INTEGRATIONS.map((i): SearchEntry => ({
    title: i.name,
    href: ecosystemPath(i.slug),
    hint: i.kind,
    group: "Integrations",
    keywords: "integration ecosystem",
  })),
  ...DOCS.map((d): SearchEntry => ({
    title: d.title,
    href: docPath(d.slug),
    hint: d.description,
    group: "Docs",
  })),
];
