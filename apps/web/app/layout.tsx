import "@fontsource-variable/inter";
import "@fontsource-variable/jetbrains-mono";
import type { Metadata, Viewport } from "next";

import { organizationJsonLd } from "@/content/seo.ts";
import { OG_IMAGE, SITE } from "@/content/site.ts";
import { InfrastructureStrip } from "@/site/InfrastructureStrip.tsx";
import { JsonLd } from "@/site/JsonLd.tsx";
import { NeonSync } from "@/site/NeonSync.tsx";
import { SmoothScroll } from "@/site/SmoothScroll.tsx";
import { SoftNavigation } from "@/site/SoftNavigation.tsx";

import "./globals.css";

export const metadata: Metadata = {
  // Google Search Console ownership of https://arlcoin.io/ (added 2026-10-05).
  verification: { google: "LLHEGdS5Ee4XR_Cn93c2NcdIwcAG5zJM3IZtCFuxeJg" },
  metadataBase: new URL(SITE.url),
  applicationName: SITE.brand,
  title: {
    default: "ARL Protocol · Verify AI Agent Work with a Public Proof on Base",
    template: "%s",
  },
  description: SITE.description,
  authors: [{ name: SITE.brand, url: SITE.url }],
  creator: SITE.brand,
  publisher: SITE.brand,
  alternates: { languages: { en: "/", "x-default": "/" } },
  openGraph: { type: "website", siteName: SITE.brand, locale: "en_US", images: [OG_IMAGE] },
  twitter: {
    card: "summary_large_image",
    site: SITE.social.xHandle,
    creator: SITE.social.xHandle,
    images: [OG_IMAGE],
  },
  keywords: [
    "ARL",
    "ARL Protocol",
    "arlcoin",
    "AI agent payments",
    "AI agent verification",
    "AI agent escrow",
    "verified AI jobs",
    "agent reputation",
    "ERC-8004",
    "ERC-8004 reputation",
    "ERC-8183",
    "x402 payments",
    "x402 escrow",
    "pay on proof",
    "staked validators",
    "MCP server",
    "AI agent trust layer",
    "Base",
    "ARL token",
  ],
  category: "technology",
  robots: {
    index: true,
    follow: true,
    googleBot: { index: true, follow: true, "max-image-preview": "large", "max-snippet": -1 },
  },
  referrer: "strict-origin-when-cross-origin",
};

export const viewport: Viewport = {
  themeColor: "#0a1226",
  colorScheme: "dark",
  width: "device-width",
  initialScale: 1,
};

export default function RootLayout({ children }: { children: React.ReactNode }) {
  return (
    <html lang="en">
      <body>
        <JsonLd data={organizationJsonLd} />
        {children}
        <InfrastructureStrip />
        <SoftNavigation />
        <SmoothScroll />
        <NeonSync />
      </body>
    </html>
  );
}
