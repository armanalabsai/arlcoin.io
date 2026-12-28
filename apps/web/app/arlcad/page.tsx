import type { Metadata } from "next";

import { ARLCAD_LINKS, ARLCAD_LOGO } from "@/content/arlcad.ts";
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
          <p lang="tr" className="text-[17px] leading-[1.5] text-fg-muted">
            ARLCAD, haritacılar ve inşaat mühendisleri için ücretsiz bir çizim ve hesap programıdır.
            Windows veya Android cihazınıza kurun ya da başka her cihazda tarayıcıda açın.
          </p>
          <p className="text-[14px] font-semibold text-fg">
            ARLCAD, an ARL PROTOCOL product · alazdg
          </p>
          <p lang="tr" className="text-[14px] font-semibold text-fg">
            ARLCAD, bir ARL PROTOCOL ürünüdür · alazdg
          </p>
        </div>
      </div>

      <section aria-labelledby="arlcad-get" className="flex flex-col gap-4">
        <h2 id="arlcad-get" className="text-[22px] font-bold">
          Get ARLCAD <span lang="tr">· ARLCAD’i edinin</span>
        </h2>
        <ArlcadDownloads />
        <p className={body}>
          Not sure which one to pick?{" "}
          <a href={ARLCAD_LINKS.steps} className={link} {...ext}>
            Step-by-step installation for every device
          </a>
          .
          <br />
          <span lang="tr">
            Hangisini seçeceğinizden emin değil misiniz?{" "}
            <a href={ARLCAD_LINKS.steps} className={link} {...ext}>
              Bütün cihazlar için adım adım kurulum
            </a>
            .
          </span>
        </p>
      </section>

      <section
        aria-labelledby="arlcad-windows"
        className="glass flex flex-col gap-2 rounded-[22px] p-6"
      >
        <h2 id="arlcad-windows" className="text-[15px] font-extrabold">
          A note for Windows <span lang="tr">· Windows notu</span>
        </h2>
        <p className={body}>
          The program is not digitally signed yet, so Windows may show a warning. If Windows blocks
          it completely, do not turn your protection off: use the “Open without installing” button
          instead.
        </p>
        <p lang="tr" className={body}>
          Program henüz dijital imzalı değil, Windows uyarı gösterebilir. Tamamen engellerse
          korumayı kapatmayın, kurmadan açma düğmesini kullanın.
        </p>
      </section>

      <FactList
        title="What it does"
        items={[
          "Opens DWG, DXF, NCZ, NCN, GSI and LandXML files.",
          "Free to download and use.",
          "In English, and in Turkish for those who prefer it.",
          "Needs no account or membership.",
          "Works without an internet connection.",
          "Your drawings stay on your own device.",
        ]}
      />

      <FactList
        title="Kısaca"
        items={[
          <span key="1" lang="tr">
            DWG, DXF, NCZ, NCN, GSI ve LandXML dosyalarını açar.
          </span>,
          <span key="free" lang="tr">
            Ücretsizdir.
          </span>,
          <span key="lang" lang="tr">
            İngilizcedir; isteyen Türkçe de kullanabilir.
          </span>,
          <span key="2" lang="tr">
            Üyelik istemez.
          </span>,
          <span key="3" lang="tr">
            İnternetsiz çalışır.
          </span>,
          <span key="4" lang="tr">
            Çizimleriniz kendi cihazınızda kalır.
          </span>,
        ]}
      />

      <section aria-labelledby="arlcad-docs" className="flex flex-col gap-3">
        <h2 id="arlcad-docs" className="text-[22px] font-bold">
          Guide and licence <span lang="tr">· Kılavuz ve sözleşme</span>
        </h2>
        <ul className={`flex list-disc flex-col gap-2 pl-5 ${body} marker:text-fg-subtle`}>
          <li>
            <a href={ARLCAD_LINKS.guideEn} className={link} {...ext}>
              User guide (English, PDF)
            </a>
          </li>
          <li lang="tr">
            <a href={ARLCAD_LINKS.guideTr} className={link} {...ext}>
              Kullanım kılavuzu (Türkçe, PDF)
            </a>
          </li>
          <li>
            <a href={ARLCAD_LINKS.licence} className={link} {...ext}>
              Licence agreement <span lang="tr">· Kullanım sözleşmesi</span>
            </a>
          </li>
        </ul>
      </section>

      <div className="flex flex-col gap-2 border-t border-line pt-6">
        <p className={body}>
          ARLCAD is not covered by ARL Protocol’s open-source licence. All rights belong to alazdg.
        </p>
        <p lang="tr" className={body}>
          ARLCAD, ARL Protocol’ün açık kaynak lisansına dahil değildir. Bütün hakları alazdg’ye
          aittir.
        </p>
      </div>
    </PageShell>
  );
}
