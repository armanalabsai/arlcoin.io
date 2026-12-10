/**
 * The ARL team page (/team).
 *
 * A person is listed only after they have joined the team and sent, in writing, the exact name,
 * role, biography, photo and CV they want shown. Photos live in public/team/. The founder is
 * added last, at the end of the list, and only when the founder asks for it.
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

export const TEAM: readonly TeamMember[] = [];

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
    what: "Grow the builder community on X, Telegram, Farcaster and dev.to, write launch posts and case studies, and bring agent teams to ARL.",
  },
];

export const TEAM_EMAIL = "team@arlcoin.io";
