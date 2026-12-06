import type { Metadata } from "next";
import Link from "next/link";
import { notFound } from "next/navigation";

import { type EcoLink, ecosystemPath, INTEGRATIONS } from "@/content/ecosystem.ts";
import { breadcrumbJsonLd } from "@/content/seo.ts";
import { OG_IMAGE } from "@/content/site.ts";
import { JsonLd } from "@/site/JsonLd.tsx";
import { PageShell } from "@/site/PageShell.tsx";

export const dynamicParams = false;

export function generateStaticParams() {
  return INTEGRATIONS.map((i) => ({ slug: i.slug }));
}

const find = (slug: string) => INTEGRATIONS.find((i) => i.slug === slug);

export async function generateMetadata({
  params,
}: PageProps<"/ecosystem/[slug]">): Promise<Metadata> {
  const item = find((await params).slug);
  if (!item) return {};
  const title = `${item.name} integration with ARL Protocol`;
  const description = `${item.name} and ARL Protocol. ${item.kind}. What it does, the standards, what works today and docs.`;
  const url = ecosystemPath(item.slug);
  return {
    title,
    description,
    alternates: { canonical: url },
    openGraph: { title, description, url, images: [OG_IMAGE] },
  };
}

const link = "text-accent underline underline-offset-4";
const h2 = "text-[26px] leading-[1.2] font-bold";
const list =
  "flex list-disc flex-col gap-2 pl-5 text-[17px] leading-[1.6] text-fg-muted marker:text-fg-subtle";

function Anchor({ l }: { l: EcoLink }) {
  return l.href.startsWith("http") ? (
    <a href={l.href} target="_blank" rel="noopener noreferrer" className={link}>
      {l.label}
    </a>
  ) : (
    <Link href={l.href} prefetch={false} className={link}>
      {l.label}
    </Link>
  );
}

export default async function IntegrationPage({ params }: PageProps<"/ecosystem/[slug]">) {
  const item = find((await params).slug);
  if (!item) notFound();
  const others = INTEGRATIONS.filter((o) => o.slug !== item.slug);
  const dot = item.statusTone === "live" ? "bg-[#34c759]" : "bg-accent";
  return (
    <PageShell eyebrow="Ecosystem" title={item.name} lead={item.kind}>
      <JsonLd
        data={breadcrumbJsonLd([
          ["Ecosystem", "/#ecosystem"],
          [item.name, ecosystemPath(item.slug)],
        ])}
      />

      <div className="flex flex-wrap items-center gap-3">
        {item.logo ? (
          // eslint-disable-next-line @next/next/no-img-element -- static export, brand mark
          <img
            src={item.logo}
            alt=""
            width={48}
            height={48}
            className="h-12 w-12 rounded-[12px] bg-white object-contain p-1.5"
          />
        ) : null}
        <span className="glass-pill inline-flex min-h-10 items-center gap-2 rounded-full px-4 text-[15px] font-semibold">
          <span aria-hidden="true" className={`h-2.5 w-2.5 rounded-full ${dot}`} />
          {item.status}
        </span>
        {item.external ? (
          <a
            href={item.external.href}
            target="_blank"
            rel="noopener noreferrer"
            className="glass-tint press inline-flex min-h-10 items-center rounded-full px-4 text-[15px] font-semibold"
          >
            {item.external.label} ↗
          </a>
        ) : null}
      </div>

      <section className="flex flex-col gap-3">
        <h2 className={h2}>What it is</h2>
        <p className="text-[17px] leading-[1.6] text-fg-muted">{item.what}</p>
      </section>

      <section className="flex flex-col gap-3">
        <h2 className={h2}>How it works with ARL</h2>
        <ol className="flex list-decimal flex-col gap-2 pl-5 text-[17px] leading-[1.6] text-fg-muted marker:font-semibold marker:text-accent">
          {item.how.map((step) => (
            <li key={step}>{step}</li>
          ))}
        </ol>
      </section>

      <section className="flex flex-col gap-3">
        <h2 className={h2}>Technical standards</h2>
        <ul className={list}>
          {item.standards.map((s) => (
            <li key={s.name}>
              {s.href ? (
                <a href={s.href} target="_blank" rel="noopener noreferrer" className={link}>
                  {s.name}
                </a>
              ) : (
                <span className="font-semibold text-heading">{s.name}</span>
              )}
              : {s.note}
            </li>
          ))}
        </ul>
      </section>

      <section className="flex flex-col gap-3">
        <h2 className={h2}>Working today</h2>
        <ul className={list}>
          {item.works.map((w) => (
            <li key={w}>{w}</li>
          ))}
        </ul>
      </section>

      <section className="glass flex flex-col gap-4 rounded-[22px] p-6">
        <h2 className="text-[15px] font-extrabold">Documentation</h2>
        <ul className="flex list-disc flex-col gap-2 pl-5 text-[15px] leading-[1.6] text-fg-muted marker:text-fg-subtle">
          {item.docs.map((d) => (
            <li key={d.href}>
              <Anchor l={d} />
            </li>
          ))}
        </ul>
      </section>

      <section className="flex flex-col gap-3">
        <h2 className={h2}>Integration status</h2>
        <p className="text-[17px] leading-[1.6] text-fg-muted">{item.status}.</p>
      </section>

      <nav aria-label="Other integrations" className="flex flex-col gap-3">
        <h2 className="text-[15px] font-extrabold">Other integrations</h2>
        <ul className="flex flex-wrap gap-2">
          {others.map((o) => (
            <li key={o.slug}>
              <Link
                href={ecosystemPath(o.slug)}
                prefetch={false}
                className="glass-pill inline-flex min-h-11 items-center rounded-full px-4 text-[15px] font-semibold"
              >
                {o.name}
              </Link>
            </li>
          ))}
        </ul>
      </nav>
    </PageShell>
  );
}
