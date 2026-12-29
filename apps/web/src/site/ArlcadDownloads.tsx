"use client";

import { useSyncExternalStore } from "react";

import { ARLCAD_LINKS, deviceFor, type ArlcadDevice } from "@/content/arlcad.ts";

const CHOICES: readonly {
  device: ArlcadDevice;
  href: string;
  title: string;
  note: string;
  newTab: boolean;
}[] = [
  {
    device: "windows",
    href: ARLCAD_LINKS.windows,
    title: "Download for Windows",
    note: "The installer for Windows computers.",
    newTab: false,
  },
  {
    device: "android",
    href: ARLCAD_LINKS.android,
    title: "Download for Android",
    note: "The app file for Android phones and tablets.",
    newTab: false,
  },
  {
    device: "web",
    href: ARLCAD_LINKS.web,
    title: "Open without installing",
    note: "For Mac, Linux, iPhone and iPad, and for any device where you would rather not install.",
    newTab: true,
  },
];

// The device is only known in the browser, so the server and the first paint show the three
// choices alike and the visitor's own is brought forward afterwards.
const never = () => () => {};
const onClient = () => deviceFor(navigator.userAgent);
const onServer = () => null;

/** The three ways to get ARLCAD. The one for the visitor's device comes first and stands out. */
export function ArlcadDownloads() {
  const mine = useSyncExternalStore<ArlcadDevice | null>(never, onClient, onServer);

  return (
    <ul className="flex flex-col gap-3">
      {CHOICES.map((c) => {
        const featured = c.device === mine;
        return (
          <li key={c.device} className={featured ? "order-first" : undefined}>
            <a
              href={c.href}
              data-device={c.device}
              data-featured={featured ? "true" : undefined}
              {...(c.newTab ? { target: "_blank", rel: "noopener" } : {})}
              className={`press flex min-h-11 flex-col gap-1 rounded-[22px] p-5 ${
                featured ? "glass-tint" : "glass"
              }`}
            >
              {featured ? (
                <span className="text-[12px] font-semibold tracking-[0.08em] uppercase">
                  For your device
                </span>
              ) : null}
              <span className="text-[19px] font-bold">{c.title}</span>
              <span className={`text-[14px] leading-[1.5] ${featured ? "" : "text-fg-muted"}`}>
                {c.note}
              </span>
            </a>
          </li>
        );
      })}
    </ul>
  );
}
