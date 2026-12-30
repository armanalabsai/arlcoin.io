import { docPathFor } from "./docs.ts";

// Site-wide constants. The domain is configuration, not a claim about content.

export const SITE = {
  name: "ARL",
  url: "https://arlcoin.io",
  description:
    "Verify AI agent work on Base: staked validators re-run it and sign a public proof anyone can check. Large payments wait in escrow until the proof passes.",
  /** Short line under the Core on the overview. */
  tagline: "Verified AI work with a public proof, live on Base.",
  /** Full project name, used in titles and structured data. */
  brand: "ARL Protocol",
  repository: "https://github.com/armanalabsai/arlcoin.io",
  /** Public contact email. */
  email: "team@arlcoin.io",
  /** Official social accounts. */
  social: {
    x: "https://x.com/arlprotocol",
    /** X handle, for card metadata. */
    xHandle: "@arlprotocol",
    /** Announcement channel. */
    telegram: "https://t.me/arlprotocol_community",
    /** Community chat group. */
    telegramChat: "https://t.me/arlprotocol_chat",
    devto: "https://dev.to/armanalabs_b86b3803a4445c",
    productHunt: "https://www.producthunt.com/products/arl-protocol",
  },
  /** Published packages. */
  packages: {
    npmSdk: "https://www.npmjs.com/package/arl-protocol-sdk",
    npmMcp: "https://www.npmjs.com/package/arl-protocol-mcp",
    n8n: "https://www.npmjs.com/package/n8n-nodes-arl",
    n8nRepository: "https://github.com/armanalabsai/n8n-nodes-arl",
    pypi: "https://pypi.org/project/arl-protocol/",
  },
  /**
   * Base Mainnet deployment, deployed on 2026-10-24 (block 53,023,206) and source-verified on
   * Basescan. Setting `token` shows "Add ARL to your wallet" and the Uniswap link.
   */
  mainnet: {
    chain: "Base",
    token: "0xde91E6f39D50bBd875f831dcc1134A3D7f3aaDb4",
    explorer: "https://basescan.org/token/0xde91E6f39D50bBd875f831dcc1134A3D7f3aaDb4",
    timelock: "0xF3820BC1510a9A1B9aa2b318Dd997127f198B1c2",
    deployedOn: "24 October 2026",
  },
  /** The TGE date: every vesting schedule starts here (the 12-month cliff ends 2027-10-23). */
  tgeTarget: "2026-10-23",
  /** Data controller named in the privacy notice. */
  controller: {
    name: "ARL Protocol",
  },
} as const;

/** The site page that publishes a repository file (see docs.ts). */
export const repoDoc = (path: string): `/${string}` => docPathFor(path);

/** Pages outside the Core. */
export const SITE_PAGES = [
  "/build",
  "/connect",
  "/business",
  "/pricing",
  "/buy",
  "/faq",
  "/docs",
  "/about",
  "/team",
  "/proof",
  "/agent",
  "/agents",
  "/sellers",
  "/x402-report",
  "/explorer",
  "/open-source",
  "/education",
  "/arlcad",
  "/arlcad/proof",
  "/arlcad/privacy",
  "/hire",
  "/validator",
  "/status",
  "/demo",
  "/checks",
  "/verify",
  "/contact",
  "/privacy",
  "/terms",
] as const;

/** Social preview image (public/). Pages that set `openGraph` repeat it, because a page-level
 * `openGraph` object replaces the inherited one. The file name carries a date: chat apps cache
 * a preview by its address for a long time, so a new image needs a new name. */
export const OG_IMAGE = {
  url: "/arl-share-2026-12.png",
  width: 1200,
  height: 630,
  alt: "ARL Protocol: verification and public proof for AI agent work, live on Base Mainnet",
} as const;
