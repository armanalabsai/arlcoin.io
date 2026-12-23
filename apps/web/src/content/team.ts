/**
 * The ARL team page (/team).
 *
 * A person is listed only after they have joined the team and sent, in writing, the exact name,
 * role, biography, photo and CV they want shown. Photos live in public/team/. The founder is always
 * first in the list; other members follow in the order they joined.
 */
export interface TeamLink {
  label: string;
  href: string;
}

export interface TeamMember {
  name: string;
  role: string;
  /** Square photo under public/team/, e.g. "/team/jane-doe.jpg". */
  photo: string;
  /** A short biography in the member's own words, one or two paragraphs. */
  bio: string;
  /** Their CV or résumé: a PDF under public/team/ or an external page. */
  cv?: string;
  links: readonly TeamLink[];
}

export const TEAM: readonly TeamMember[] = [
  {
    name: "Alaz Dağhan Yıldız",
    role: "Founder and CEO",
    photo: "/team/alaz-daghan-yildiz.jpg",
    bio: "Web3 and AI developer. Founder of ARL Protocol.",
    links: [],
  },
];

/** Open roles shown under "Join the team". */
export const OPEN_ROLES: readonly { title: string; what: string }[] = [
  {
    title: "Solidity developer",
    what: "Escrow, validator bonds, ERC-8004 records and Foundry tests.",
  },
  {
    title: "Integration developer (TypeScript/Python)",
    what: "Connect ARL to MCP, AI SDKs and agent frameworks.",
  },
  {
    title: "Growth and marketing lead",
    what: "Grow the builder community on X, Telegram and dev.to, write launch posts and case studies, and bring agent teams to ARL. The role comes with its own marketing budget in ARL.",
  },
  {
    title: "Partnerships lead",
    what: "Turn conversations with agent platforms, payment rails and e-commerce tools into working pilots.",
  },
];

export const TEAM_EMAIL = "team@arlcoin.io";
