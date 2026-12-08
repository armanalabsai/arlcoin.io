"use client";

import { usePathname } from "next/navigation";
import { useEffect, useRef, useState } from "react";

import { InstallApp } from "~~/components/arl/InstallApp";
import { NavCards } from "~~/components/arl/NavCards";
import { RainbowKitCustomConnectButton } from "~~/components/scaffold-eth";

export function Header() {
  const pathname = usePathname();
  // The screen the menu was opened on: moving to another screen (a card, Back) closes it.
  const [openOn, setOpenOn] = useState<string | null>(null);
  const open = openOn === pathname;
  const setOpen = (next: boolean) => {
    setOpenOn(next ? pathname : null);
  };
  const button = useRef<HTMLButtonElement>(null);
  const panel = useRef<HTMLDivElement>(null);

  // Escape closes it; focus moves into the panel and back to the button.
  useEffect(() => {
    if (!open) return;
    panel.current?.focus();
    const onKey = (e: KeyboardEvent) => {
      if (e.key === "Escape") setOpenOn(null);
    };
    document.addEventListener("keydown", onKey);
    const opener = button.current;
    return () => {
      document.removeEventListener("keydown", onKey);
      opener?.focus();
    };
  }, [open]);

  return (
    <>
      <header className="glass-bar sticky top-0 z-30">
        <div className="mx-auto flex max-w-5xl items-center gap-3 px-4 py-3">
          <button
            ref={button}
            type="button"
            className="menu-orb"
            aria-label={open ? "Close menu" : "Menu"}
            aria-expanded={open}
            aria-controls="app-menu"
            onClick={() => {
              setOpen(!open);
            }}
          >
            <svg viewBox="0 0 24 24" aria-hidden="true">
              {open ? (
                <path d="M6 6l12 12M18 6L6 18" />
              ) : (
                <>
                  <rect x="4" y="4" width="6.5" height="6.5" rx="2" />
                  <rect x="13.5" y="4" width="6.5" height="6.5" rx="2" />
                  <rect x="4" y="13.5" width="6.5" height="6.5" rx="2" />
                  <rect x="13.5" y="13.5" width="6.5" height="6.5" rx="2" />
                </>
              )}
            </svg>
          </button>
          {/* The logo leads to the arlcoin.io home page, which is outside this app (served under
              /app), so it is a plain link and not a router link. */}
          {/* eslint-disable-next-line @next/next/no-html-link-for-pages -- the site, not an app page */}
          <a
            href="/"
            aria-label="ARL home page"
            className="flex items-center gap-2 text-sm font-semibold tracking-tight"
          >
            {/* eslint-disable-next-line @next/next/no-img-element */}
            <img
              src={`${process.env.NEXT_PUBLIC_BASE_PATH ?? ""}/icon.svg`}
              alt=""
              width={24}
              height={24}
            />
            <span>ARL App</span>
          </a>
          <div className="ml-auto flex items-center gap-2">
            <InstallApp />
            <RainbowKitCustomConnectButton />
          </div>
        </div>
      </header>
      {open ? (
        // Outside the header: its blur would trap a fixed panel inside the header's own box.
        // A click on the dimmed space around the cards closes the menu.
        <div
          id="app-menu"
          ref={panel}
          tabIndex={-1}
          className="menu-panel"
          onClick={(e) => {
            if (e.target === e.currentTarget) setOpen(false);
          }}
        >
          <nav className="mx-auto w-full max-w-5xl px-4 py-6" aria-label="Main">
            <NavCards
              onPick={() => {
                setOpen(false);
              }}
            />
          </nav>
        </div>
      ) : null}
    </>
  );
}
