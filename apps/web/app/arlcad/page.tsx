import type { Metadata } from "next";
import Link from "next/link";

import {
  ARLCAD_FEEDBACK,
  ARLCAD_FORMATS,
  ARLCAD_LINKS,
  ARLCAD_LOGO,
  ARLCAD_QUESTIONS,
  ARLCAD_VIDEO,
  arlcadFaqJsonLd,
  arlcadSoftwareJsonLd,
  arlcadVideoJsonLd,
} from "@/content/arlcad.ts";
import { breadcrumbJsonLd } from "@/content/seo.ts";
import { OG_IMAGE } from "@/content/site.ts";
import { withBase } from "@/core/basePath.ts";
import { ArlcadDownloads } from "@/site/ArlcadDownloads.tsx";
import { JsonLd } from "@/site/JsonLd.tsx";
import { FactList, PageShell } from "@/site/PageShell.tsx";

const title = "ARLCAD: drawing and survey program · ARL Protocol";
const description =
  "ARLCAD is free. It opens DWG, DXF, NCZ, NCN, GSI and LandXML, needs no account and works offline. For Windows and Android, or in a browser.";

export const metadata: Metadata = {
  title,
  description,
  alternates: { canonical: "/arlcad" },
  openGraph: { title, description, url: "/arlcad", images: [OG_IMAGE] },
};

const link = "text-accent underline underline-offset-4";
const ext = { target: "_blank", rel: "noopener" } as const;
const body = "text-[15px] leading-[1.6] text-fg-muted";

export default function ArlcadPage() {
  return (
    <PageShell
      eyebrow="ARLCAD"
      title="Drawing and calculation for surveyors and civil engineers."
      lead="ARLCAD is a free drawing and calculation program for surveyors and civil engineers. Install it on Windows or Android, or open it in a browser on any other device."
    >
      <JsonLd data={breadcrumbJsonLd([["ARLCAD", "/arlcad"]])} />
      <JsonLd data={arlcadSoftwareJsonLd()} />
      <JsonLd data={arlcadFaqJsonLd()} />
      <JsonLd data={arlcadVideoJsonLd()} />

      <div className="flex items-center gap-5">
        {/* eslint-disable-next-line @next/next/no-img-element -- static export, logo under public/ */}
        <img
          src={withBase(ARLCAD_LOGO)}
          alt="ARLCAD logo"
          width={96}
          height={96}
          className="h-24 w-24 shrink-0 rounded-[22px]"
        />
        <div className="flex flex-col gap-2">
          <p className="text-[14px] font-semibold text-fg">
            ARLCAD, an ARL PROTOCOL product · alazdg
          </p>
        </div>
      </div>

      <section aria-labelledby="arlcad-get" className="flex flex-col gap-4">
        <h2 id="arlcad-get" className="text-[22px] font-bold">
          Get ARLCAD
        </h2>
        <ArlcadDownloads />
        <p className={body}>
          Not sure which one to pick?{" "}
          <a href={ARLCAD_LINKS.steps} className={link} {...ext}>
            Step-by-step installation for every device
          </a>
          .
        </p>
      </section>

      <section aria-labelledby="arlcad-tour" className="flex flex-col gap-4">
        <h2 id="arlcad-tour" className="text-[22px] font-bold">
          See it in under a minute
        </h2>
        <video
          controls
          playsInline
          preload="metadata"
          poster={ARLCAD_VIDEO.poster}
          aria-label={`${ARLCAD_VIDEO.title}: a silent tour with captions`}
          className="glass block aspect-video w-full rounded-[22px] bg-black"
        >
          <source src={ARLCAD_VIDEO.src} type="video/mp4" />
        </video>
        <p className={body}>
          Opening a survey file, zooming into parcels, the survey, cadastre, GPS and construction
          tools, layers and measurements, and the same drawing on a phone. No sound, the captions
          say it all.
        </p>
      </section>

      <section
        aria-labelledby="arlcad-windows"
        className="glass flex flex-col gap-2 rounded-[22px] p-6"
      >
        <h2 id="arlcad-windows" className="text-[15px] font-extrabold">
          A note for Windows
        </h2>
        <p className={body}>
          The program is not digitally signed yet, so Windows may show a warning. If Windows blocks
          it completely, do not turn your protection off: use the “Open without installing” button
          instead.
        </p>
        <p className={body}>
          To install with no warning at all, open ARLCAD in Chrome or Edge with the “Open without
          installing” button and choose Install in the address bar. It gets its own window and its
          own icon, and keeps working without an internet connection.
        </p>
      </section>

      <section
        aria-labelledby="arlcad-proof"
        className="glass flex flex-col gap-2 rounded-[22px] p-6"
      >
        <h2 id="arlcad-proof" className="text-[15px] font-extrabold">
          Prove when a drawing was delivered
        </h2>
        <p className={body}>
          Record a drawing with ARL Protocol and whoever receives it can check when it was recorded
          and that it is unchanged. The file never leaves your device.{" "}
          <Link href="/arlcad/proof" className={link}>
            Open the drawing proof
          </Link>
          .
        </p>
      </section>

      <FactList
        title="What it does"
        items={[
          "Opens DWG, DXF, NCZ, NCN, GSI and LandXML files.",
          "Free to download and use.",
          "Languages: English and Turkish.",
          "Needs no account or membership.",
          "Works without an internet connection.",
          "Your drawings stay on your own device.",
        ]}
      />

      <section aria-labelledby="arlcad-questions" className="flex flex-col gap-4">
        <h2 id="arlcad-questions" className="text-[22px] font-bold">
          Questions
        </h2>
        <dl className="flex flex-col gap-4">
          {ARLCAD_QUESTIONS.map((q) => (
            <div key={q.question} className="flex flex-col gap-1">
              <dt className="text-[15px] font-extrabold">{q.question}</dt>
              <dd className={body}>{q.answer}</dd>
            </div>
          ))}
        </dl>
      </section>

      <section aria-labelledby="arlcad-files" className="flex flex-col gap-4">
        <h2 id="arlcad-files" className="text-[22px] font-bold">
          Open your files
        </h2>
        <dl className="flex flex-col gap-4">
          {ARLCAD_FORMATS.map((f) => (
            <div key={f.ext} id={`open-${f.ext.toLowerCase()}`} className="flex flex-col gap-1">
              <dt className="text-[15px] font-extrabold">{f.question}</dt>
              <dd className={body}>{f.answer}</dd>
            </div>
          ))}
        </dl>
      </section>

      <section aria-labelledby="arlcad-docs" className="flex flex-col gap-3">
        <h2 id="arlcad-docs" className="text-[22px] font-bold">
          Guide and licence
        </h2>
        <ul className={`flex list-disc flex-col gap-2 pl-5 ${body} marker:text-fg-subtle`}>
          <li>
            <a href={ARLCAD_LINKS.guideEn} className={link} {...ext}>
              User guide (English, PDF)
            </a>
          </li>
          <li>
            <a href={ARLCAD_LINKS.guideTr} className={link} {...ext}>
              User guide (Turkish, PDF)
            </a>
          </li>
          <li>
            <a href={ARLCAD_LINKS.licence} className={link} {...ext}>
              Licence agreement
            </a>
          </li>
        </ul>
      </section>

      <section aria-labelledby="arlcad-feedback" className="flex flex-col gap-2">
        <h2 id="arlcad-feedback" className="text-[22px] font-bold">
          Problems and requests
        </h2>
        <p className={body}>
          Found a file that does not open, or miss a tool you need? Write to{" "}
          <a href={`mailto:${ARLCAD_FEEDBACK}?subject=ARLCAD`} className={link}>
            {ARLCAD_FEEDBACK}
          </a>{" "}
          and say which device you use.
        </p>
      </section>

      <div className="flex flex-col gap-2 border-t border-line pt-6">
        <p className={body}>
          ARLCAD is not covered by ARL Protocol’s open-source licence. All rights belong to alazdg.
        </p>
        <p className={body}>
          <Link href="/arlcad/privacy" className={link}>
            Privacy
          </Link>
          : what the program sends off your device and what stays with you.
        </p>
      </div>
    </PageShell>
  );
}
