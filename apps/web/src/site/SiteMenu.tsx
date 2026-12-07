"use client";

import Link from "next/link";
import { usePathname } from "next/navigation";
import { useEffect, useId, useRef, useState } from "react";

// The header menu (☰): the main pages, with Token as its last item. It closes on a choice,
// on Escape, on a click outside, and when the page changes.
const ITEMS: readonly (readonly [string, string])[] = [
  ["Verify your code", "/verify"],
  ["Trust Explorer", "/explorer"],
  ["Run a validator", "/validator"],
  ["Hire the agent", "/hire"],
  ["Build", "/build"],
  ["Docs", "/docs"],
  ["Ecosystem", "/#ecosystem"],
  ["Open source", "/open-source"],
  ["Token", "/buy"],
];

export function SiteMenu({ current }: { current?: "contact" | "faq" | "about" | "buy" }) {
  const [open, setOpen] = useState(false);
  const pathname = usePathname();
  const root = useRef<HTMLDivElement>(null);
  const id = useId();

  // Close when the page changes (adjusting state during render, not in an effect).
  const [shownOn, setShownOn] = useState(pathname);
  if (shownOn !== pathname) {
    setShownOn(pathname);
    setOpen(false);
  }
  useEffect(() => {
    if (!open) return;
    const onKey = (e: KeyboardEvent) => e.key === "Escape" && setOpen(false);
    const onClick = (e: MouseEvent) => {
      if (root.current && !root.current.contains(e.target as Node)) setOpen(false);
    };
    document.addEventListener("keydown", onKey);
    document.addEventListener("mousedown", onClick);
    return () => {
      document.removeEventListener("keydown", onKey);
      document.removeEventListener("mousedown", onClick);
    };
  }, [open]);

  return (
    <div ref={root} className="relative">
      <button
        type="button"
        aria-label="Menu"
        aria-expanded={open}
        aria-controls={id}
        onClick={() => setOpen((o) => !o)}
        className="inline-flex min-h-11 items-center"
      >
        <span className="glass-tint inline-flex h-8 w-11 items-center justify-center rounded-full">
          <svg width="16" height="16" viewBox="0 0 16 16" aria-hidden="true" fill="none">
            <path
              d="M2 4h12M2 8h12M2 12h12"
              stroke="currentColor"
              strokeWidth="1.8"
              strokeLinecap="round"
            />
          </svg>
        </span>
      </button>
      {open && (
        <nav
          id={id}
          aria-label="Menu"
          className="material-bar absolute top-full right-0 mt-2 w-56 rounded-[18px] border border-line p-2 shadow-xl"
        >
          <ul className="flex flex-col">
            {ITEMS.map(([label, href]) => (
              <li key={href}>
                <Link
                  href={href}
                  prefetch={false}
                  onClick={() => setOpen(false)}
                  aria-current={
                    pathname?.replace(/\/$/, "") === href || `/${current}` === href
                      ? "page"
                      : undefined
                  }
                  className="flex min-h-11 items-center rounded-xl px-3 text-[14px] text-fg-muted transition-colors hover:bg-white/5 hover:text-fg"
                >
                  {label}
                </Link>
              </li>
            ))}
          </ul>
        </nav>
      )}
    </div>
  );
}
