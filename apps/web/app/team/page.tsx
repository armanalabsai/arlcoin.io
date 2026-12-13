import type { Metadata } from "next";

import { breadcrumbJsonLd } from "@/content/seo.ts";
import { OG_IMAGE } from "@/content/site.ts";
import { OPEN_ROLES, TEAM, TEAM_EMAIL, type TeamMember } from "@/content/team.ts";
import { withBase } from "@/core/basePath.ts";
import { JsonLd } from "@/site/JsonLd.tsx";
import { PageShell } from "@/site/PageShell.tsx";

const title = "Team · The People Building ARL Protocol";
const description =
  "The people building ARL Protocol, the verification layer for AI agent work on Base, and the open roles to join them.";

export const metadata: Metadata = {
  title,
  description,
  alternates: { canonical: "/team" },
  openGraph: { title, description, url: "/team", images: [OG_IMAGE] },
};

const link = "text-accent underline underline-offset-4";
const ext = { rel: "noopener noreferrer", target: "_blank" } as const;
const href = (h: string) => (h.startsWith("/") ? withBase(h) : h);

function MemberCard({ m }: { m: TeamMember }) {
  return (
    <li className="glass flex flex-col gap-4 rounded-[22px] p-6 sm:flex-row sm:items-start">
      {/* eslint-disable-next-line @next/next/no-img-element -- static export, photo under public/team */}
      <img
        src={withBase(m.photo)}
        alt={`Photo of ${m.name}`}
        width={112}
        height={112}
        className="h-28 w-28 shrink-0 rounded-full object-cover"
      />
      <div className="flex flex-col gap-2">
        <h3 className="text-[19px] font-bold">{m.name}</h3>
        <p className="text-[15px] font-semibold text-accent">{m.role}</p>
        <p className="text-[15px] leading-[1.6] whitespace-pre-line text-fg-muted">{m.bio}</p>
        <p className="flex flex-wrap gap-x-4 text-[14px]">
          {m.cv ? (
            <a href={href(m.cv)} {...ext} className={link}>
              CV
            </a>
          ) : null}
          {m.links.map((l) => (
            <a key={l.href} href={l.href} {...ext} className={link}>
              {l.label}
            </a>
          ))}
        </p>
      </div>
    </li>
  );
}

export default function TeamPage() {
  return (
    <PageShell
      eyebrow="Team"
      title="The ARL team"
      lead="The people building ARL Protocol. We work in the open: code through pull requests and CI, decisions in writing, from anywhere in the world."
    >
      <JsonLd data={breadcrumbJsonLd([["Team", "/team"]])} />

      {TEAM.length > 0 ? (
        <section className="flex flex-col gap-4" aria-label="Team members">
          <ul className="flex flex-col gap-4">
            {TEAM.map((m) => (
              <MemberCard key={m.name} m={m} />
            ))}
          </ul>
        </section>
      ) : null}

      <section className="glass flex flex-col gap-4 rounded-[22px] p-6">
        <h2 className="text-[19px] font-extrabold">Join the team</h2>
        <ul className="flex list-disc flex-col gap-2 pl-5 text-[15px] leading-[1.6] text-fg-muted marker:text-fg-subtle">
          {OPEN_ROLES.map((r) => (
            <li key={r.title}>
              <strong className="text-fg">{r.title}</strong>: {r.what}
            </li>
          ))}
        </ul>
        <p className="text-[15px] leading-[1.6] text-fg-muted">
          Each role starts with a small paid trial task, scoped in writing. All work is remote and
          async. Paid in ARL, with a longer-term allocation for people who stay. Core team members
          are presented on this page with their bio, photo, background and links, a public reference
          for their future work. Apply at{" "}
          <a href={`mailto:${TEAM_EMAIL}`} className={link}>
            {TEAM_EMAIL}
          </a>{" "}
          with your GitHub, X or LinkedIn and one piece of work you are proud of.
        </p>
      </section>
    </PageShell>
  );
}
