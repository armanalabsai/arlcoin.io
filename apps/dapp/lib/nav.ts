// Every screen of the app, as the menu cards show it. Work comes first: what ARL does (jobs
// checked before anyone is paid) leads, the token's own screens follow.
import { ARL, IS_LOCAL } from "~~/lib/contracts";

/** "work" cards glow gold, "money" cards dollar green. */
export type Tone = "work" | "money";

export type IconName =
  | "jobs"
  | "verified"
  | "wallet"
  | "staking"
  | "trade"
  | "claim"
  | "vesting"
  | "liquidity"
  | "payments"
  | "network"
  | "scan"
  | "private";

export interface Destination {
  href: string;
  label: string;
  blurb: string;
  tone: Tone;
  icon: IconName;
  /** Large card at the top; the rest sit in a smaller row below. */
  main?: boolean;
}

// Payments uses a contract that is not on Base Mainnet yet: local builds only.
// Private shows wherever the anonymous signals contract is recorded for the chain.
const HAS_SIGNAL = "ARLAnonymousSignal" in ARL;

export const DESTINATIONS: Destination[] = [
  {
    href: "/jobs",
    label: "Jobs",
    blurb: "Hire an AI agent. Payment waits in escrow until the work is checked.",
    tone: "work",
    icon: "jobs",
    main: true,
  },
  {
    href: "/verified",
    label: "Verified",
    blurb: "Jobs checked by validators before anyone is paid.",
    tone: "work",
    icon: "verified",
    main: true,
  },
  {
    href: "/",
    label: "Wallet",
    blurb: "Your balance, and sending ARL.",
    tone: "money",
    icon: "wallet",
    main: true,
  },
  {
    href: "/staking",
    label: "Staking",
    blurb: "Lock ARL and earn rewards.",
    tone: "money",
    icon: "staking",
    main: true,
  },
  {
    href: "/trade",
    label: "Trade",
    blurb: "Buy or sell ARL.",
    tone: "money",
    icon: "trade",
    main: true,
  },
  { href: "/claim", label: "Claim", blurb: "ARL waiting for you.", tone: "money", icon: "claim" },
  {
    href: "/vesting",
    label: "Vesting",
    blurb: "ARL that unlocks over time.",
    tone: "money",
    icon: "vesting",
  },
  {
    href: "/liquidity",
    label: "Liquidity",
    blurb: "Add to the pool and earn.",
    tone: "money",
    icon: "liquidity",
  },
  ...(IS_LOCAL
    ? [
        {
          href: "/payments",
          label: "Payments",
          blurb: "Pay per request.",
          tone: "work" as const,
          icon: "payments" as const,
        },
      ]
    : []),
  {
    href: "/network",
    label: "Network",
    blurb: "Validators and services.",
    tone: "work",
    icon: "network",
  },
  { href: "/scan", label: "Scan", blurb: "Look up a job or address.", tone: "work", icon: "scan" },
  ...(HAS_SIGNAL
    ? [
        {
          href: "/private",
          label: "Private",
          blurb: "Anonymous signals and votes.",
          tone: "work" as const,
          icon: "private" as const,
        },
      ]
    : []),
];
