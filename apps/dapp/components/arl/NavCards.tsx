"use client";

import Link from "next/link";
import { usePathname } from "next/navigation";
import type { ReactNode } from "react";

import { DESTINATIONS } from "~~/lib/nav";
import type { Destination, IconName } from "~~/lib/nav";

// Line icons on a 24 px grid, drawn with the card's tone.
const ICONS: Record<IconName, ReactNode> = {
  jobs: (
    <>
      <rect x="3.5" y="7" width="17" height="12" rx="2.5" />
      <path d="M9 7V5.5A1.5 1.5 0 0 1 10.5 4h3A1.5 1.5 0 0 1 15 5.5V7M3.5 12h17" />
    </>
  ),
  verified: (
    <>
      <path d="M12 3l7 3v5.5c0 4.3-2.9 7.6-7 9.5-4.1-1.9-7-5.2-7-9.5V6z" />
      <path d="M8.5 12l2.5 2.5 4.5-5" />
    </>
  ),
  wallet: (
    <>
      <rect x="3" y="6" width="18" height="13" rx="3" />
      <path d="M3 10h18M16 15h2" />
    </>
  ),
  staking: (
    <>
      <path d="M12 3l8 4.5v9L12 21l-8-4.5v-9z" />
      <path d="M12 12l8-4.5M12 12v9M12 12L4 7.5" />
    </>
  ),
  trade: <path d="M7 4v16M7 4L4 7M7 4l3 3M17 20V4M17 20l-3-3M17 20l3-3" />,
  claim: <path d="M12 3v12M7 10l5 5 5-5M5 20h14" />,
  vesting: (
    <>
      <circle cx="12" cy="12" r="8.5" />
      <path d="M12 7v5l3 2" />
    </>
  ),
  liquidity: <path d="M12 3.5c3.5 4 5.5 6.8 5.5 9.5a5.5 5.5 0 0 1-11 0c0-2.7 2-5.5 5.5-9.5z" />,
  payments: (
    <>
      <rect x="3" y="5.5" width="18" height="13" rx="2.5" />
      <path d="M3 9.5h18M7 14.5h4" />
    </>
  ),
  network: (
    <>
      <circle cx="12" cy="5" r="2" />
      <circle cx="5" cy="18" r="2" />
      <circle cx="19" cy="18" r="2" />
      <path d="M12 7v4M12 11l-6 5.5M12 11l6 5.5" />
    </>
  ),
  scan: (
    <>
      <circle cx="11" cy="11" r="6.5" />
      <path d="M16 16l4.5 4.5" />
    </>
  ),
  private: (
    <>
      <rect x="5" y="11" width="14" height="9" rx="2.5" />
      <path d="M8 11V8a4 4 0 0 1 8 0v3" />
    </>
  ),
};

export function NavIcon({ name }: { name: IconName }) {
  return (
    <svg viewBox="0 0 24 24" aria-hidden="true" className="nav-icon">
      {ICONS[name]}
    </svg>
  );
}

/** Whether `href` is the screen at `pathname` (the static copy adds a trailing slash). */
function isCurrent(pathname: string, href: string): boolean {
  const path = pathname.length > 1 ? pathname.replace(/\/$/, "") : pathname;
  return path === href;
}

/**
 * Every screen as glass cards: the main ones large, the rest in a smaller row.
 * `extra` adds a live line to a card (a balance, a reward), keyed by its href.
 */
export function NavCards({
  extra = {},
  onPick,
}: {
  extra?: Partial<Record<string, ReactNode>>;
  onPick?: () => void;
}) {
  const pathname = usePathname();
  const card = (d: Destination) => {
    const here = isCurrent(pathname, d.href);
    return (
      <Link
        key={d.href}
        href={d.href}
        onClick={onPick}
        aria-current={here ? "page" : undefined}
        data-tone={d.tone}
        className={`nav-card ${d.main ? "nav-card-main" : "nav-card-small"}`}
      >
        <span className="nav-orb">
          <NavIcon name={d.icon} />
        </span>
        <span className="min-w-0">
          <span className="block text-base font-extrabold text-white">{d.label}</span>
          <span className="mt-0.5 block text-[13px] leading-snug text-muted">{d.blurb}</span>
          {extra[d.href] ? (
            <span className="nav-live mt-1.5 block text-sm font-semibold">{extra[d.href]}</span>
          ) : null}
        </span>
        {here ? <span className="nav-here">You are here</span> : null}
      </Link>
    );
  };
  return (
    <div className="flex flex-col gap-3">
      <div className="grid grid-cols-1 gap-3 sm:grid-cols-2 lg:grid-cols-6">
        {DESTINATIONS.filter((d) => d.main).map(card)}
      </div>
      <div className="grid grid-cols-2 gap-3 sm:grid-cols-3 lg:grid-cols-6">
        {DESTINATIONS.filter((d) => !d.main).map(card)}
      </div>
    </div>
  );
}
