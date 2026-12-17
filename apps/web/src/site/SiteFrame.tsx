import Link from "next/link";

import { docPath } from "@/content/docs.ts";
import { LAYERS, pathFor } from "@/content/registry.ts";
import { SITE } from "@/content/site.ts";
import { SOLUTIONS } from "@/content/solutions.ts";
import { withBase } from "@/core/basePath.ts";

import { LiveStatus } from "./LiveStatus.tsx";
import { HomeLink } from "./HomeLink.tsx";
import { SiteLinks } from "./SiteLinks.tsx";

interface NavItem {
  readonly label: string;
  readonly href: string;
  readonly note?: string;
}

/** The three products, first in the header: each opens the page of a working feature. */
export const PRODUCTS: readonly NavItem[] = [
  { label: "Verify AI work", href: "/verify-ai-agent-output", note: "Staked validators re-run it" },
  { label: "Order Proof", href: "/order-proof", note: "Refunds: approve or hold" },
  { label: "Logistics Proof", href: "/logistics-proof", note: "Who handed what to whom" },
];
const MAIN: readonly NavItem[] = [
  { label: "Developers", href: "/build" },
  { label: "Explorer", href: "/explorer" },
  { label: "Status", href: "/status" },
  { label: "Pricing", href: "/pricing" },
];
/** For investors and partners: what is built, how it is secured, where it goes, who builds it. */
const COMPANY: readonly NavItem[] = [
  ...LAYERS.filter((l) => l.id !== "token").map((l) => ({ label: l.title, href: pathFor(l.id) })),
  { label: "Team", href: "/team" },
  { label: "About", href: "/about" },
  { label: "Docs", href: "/docs" },
];

/** A header group that opens on click or keyboard, without script. */
function NavGroup({ label, items }: { label: string; items: readonly NavItem[] }) {
  return (
    <details className="nav-group group relative">
      <summary className="nav-pearl inline-flex min-h-11 cursor-pointer list-none items-center gap-1.5">
        {label}
        <span
          aria-hidden="true"
          className="text-[11px] opacity-70 transition-transform group-open:rotate-180"
        >
          ▾
        </span>
      </summary>
      <ul className="material-surface nav-menu absolute top-full left-1/2 z-40 mt-2 w-[260px] -translate-x-1/2 rounded-[18px] border border-line p-2">
        {items.map((i) => (
          <li key={i.href}>
            <Link
              href={i.href}
              prefetch={false}
              className="flex min-h-11 flex-col justify-center rounded-[12px] px-3 py-2 hover:bg-accent-faint"
            >
              <span className="text-[14px] font-semibold text-heading">{i.label}</span>
              {i.note && <span className="text-[12px] text-fg-muted">{i.note}</span>}
            </Link>
          </li>
        ))}
      </ul>
    </details>
  );
}

/** Header of the landing page and the standalone pages: brand, the layers, and the actions. */
export function SiteHeader({ current }: { current?: "contact" | "faq" | "about" }) {
  return (
    <header className="material-bar sticky top-0 z-30 border-b border-line">
      <div className="mx-auto flex h-14 max-w-[1320px] items-center justify-between gap-6 px-4 sm:px-6">
        <div className="flex shrink-0 items-center gap-2.5">
          <HomeLink />
          <LiveStatus />
        </div>
        <nav aria-label="Main" className="hidden xl:block">
          <ul className="flex items-center gap-7 text-[15px] font-medium tracking-[0.01em] xl:gap-9">
            <li>
              <NavGroup label="Products" items={PRODUCTS} />
            </li>
            {MAIN.map((m) => (
              <li key={m.href}>
                <Link
                  href={m.href}
                  prefetch={false}
                  className="nav-pearl inline-flex min-h-11 items-center"
                >
                  {m.label}
                </Link>
              </li>
            ))}
            <li>
              <NavGroup label="Company" items={COMPANY} />
            </li>
          </ul>
        </nav>
        <SiteLinks current={current} />
      </div>
    </header>
  );
}

export function SiteFooter() {
  return (
    <footer className="border-t border-line px-4 py-10 sm:px-6">
      <div className="mx-auto grid max-w-[1320px] gap-8 text-[12px] leading-[1.6] text-fg-subtle lg:grid-cols-[1fr_1.4fr_1.4fr]">
        <div className="flex flex-col gap-2">
          <span className="text-[15px] font-bold text-heading">ARL Protocol</span>
          <p className="max-w-[300px] text-[13px] text-fg-muted">
            The verification layer: proof that the work was done, for AI agents, online orders and
            logistics. Open source, on Base.
          </p>
        </div>
        <div className="flex flex-col gap-1">
          <span className="text-[11px] font-semibold tracking-[0.14em] text-accent uppercase">
            Use cases
          </span>
          <UseCaseLinks />
        </div>
        <div className="flex flex-col gap-1">
          <span className="text-[11px] font-semibold tracking-[0.14em] text-accent uppercase">
            Site and community
          </span>
          <FooterLinks />
        </div>
      </div>
    </footer>
  );
}

/** The landing pages, linked from every page so search engines and readers can find them. */
export function UseCaseLinks() {
  const link = "inline-flex min-h-11 items-center hover:text-fg";
  return (
    <nav aria-label="Use cases" className="flex flex-wrap gap-x-5">
      {SOLUTIONS.map((s) => (
        <Link key={s.slug} href={`/${s.slug}`} prefetch={false} className={link}>
          {s.short}
        </Link>
      ))}
    </nav>
  );
}

export function FooterLinks() {
  const link = "inline-flex min-h-11 items-center hover:text-fg";
  return (
    <nav aria-label="Site" className="flex shrink-0 flex-wrap gap-x-5">
      <a href={withBase("/app/")} className={link}>
        App
      </a>
      <Link href="/buy" prefetch={false} className={link}>
        Get ARL
      </Link>
      <Link href="/faq" prefetch={false} className={link}>
        FAQ
      </Link>
      <Link href="/about" prefetch={false} className={link}>
        About
      </Link>
      <Link href="/team" prefetch={false} className={link}>
        Team
      </Link>
      <Link href="/proof" prefetch={false} className={link}>
        Proof
      </Link>
      <Link href="/demo" prefetch={false} className={link}>
        Try a job
      </Link>
      <Link href="/business" prefetch={false} className={link}>
        For companies
      </Link>
      <Link href="/agents" prefetch={false} className={link}>
        Agents
      </Link>
      <Link href="/explorer" prefetch={false} className={link}>
        Trust Explorer
      </Link>
      <Link href="/sellers" prefetch={false} className={link}>
        x402 services
      </Link>
      <Link href="/hire" prefetch={false} className={link}>
        Hire the agent
      </Link>
      <Link href="/validator" prefetch={false} className={link}>
        Run a validator
      </Link>
      <Link href="/open-source" prefetch={false} className={link}>
        Open source
      </Link>
      <Link href="/education" prefetch={false} className={link}>
        Education
      </Link>
      <Link href="/status" prefetch={false} className={link}>
        Status
      </Link>
      <Link href="/contact" prefetch={false} className={link}>
        Contact
      </Link>
      <Link href="/privacy" prefetch={false} className={link}>
        Privacy
      </Link>
      <Link href="/terms" prefetch={false} className={link}>
        Terms
      </Link>
      <Link href={docPath("security")} prefetch={false} className={link}>
        Security
      </Link>
      <Link href="/docs" prefetch={false} className={link}>
        Docs
      </Link>
      <a href={SITE.repository} rel="me noopener noreferrer" target="_blank" className={link}>
        GitHub
      </a>
      <a href={SITE.packages.npmSdk} rel="noopener noreferrer" target="_blank" className={link}>
        npm
      </a>
      <a href={SITE.packages.pypi} rel="noopener noreferrer" target="_blank" className={link}>
        PyPI
      </a>
      <a href={SITE.packages.n8n} rel="noopener noreferrer" target="_blank" className={link}>
        n8n node
      </a>
      <a href={SITE.social.x} rel="me noopener noreferrer" target="_blank" className={link}>
        X @arlprotocol
      </a>
      <a href={SITE.social.telegram} rel="me noopener noreferrer" target="_blank" className={link}>
        Telegram
      </a>
      <a
        href={SITE.social.telegramChat}
        rel="me noopener noreferrer"
        target="_blank"
        className={link}
      >
        Telegram chat
      </a>
      <a href={SITE.social.devto} rel="me noopener noreferrer" target="_blank" className={link}>
        DEV
      </a>
      <a
        href={SITE.social.productHunt}
        rel="me noopener noreferrer"
        target="_blank"
        className={link}
      >
        Product Hunt
      </a>
      <a
        href={`${SITE.repository}/blob/main/LICENSE`}
        rel="noopener noreferrer"
        target="_blank"
        className={link}
      >
        Apache-2.0
      </a>
      <a
        href={`${SITE.packages.n8nRepository}/blob/main/LICENSE`}
        rel="noopener noreferrer"
        target="_blank"
        className={link}
      >
        MIT (n8n node)
      </a>
    </nav>
  );
}
