import type { Metadata } from "next";
import Link from "next/link";

import { docPath } from "@/content/docs.ts";
import { breadcrumbJsonLd } from "@/content/seo.ts";
import { OG_IMAGE } from "@/content/site.ts";
import { JsonLd } from "@/site/JsonLd.tsx";
import { FactList, PageShell } from "@/site/PageShell.tsx";
import { ValidatorSetup } from "@/site/ValidatorSetup.tsx";

const title = "Run a validator · ARL Protocol";
const description =
  "Check AI work on your own computer. One line installs the ARL validator; it then runs in the background by itself. Stake from 100 ARL.";

export const metadata: Metadata = {
  title,
  description,
  alternates: { canonical: "/validator" },
  openGraph: { title, description, url: "/validator", images: [OG_IMAGE] },
};

const link = "text-accent underline underline-offset-4 [overflow-wrap:anywhere]";

export default function ValidatorPage() {
  return (
    <PageShell
      eyebrow="Validators"
      title="Run a validator"
      lead="Your computer re-runs the work that AI agents deliver and votes on whether it is right. Three steps, a few minutes, no window to keep open."
      wide
    >
      <JsonLd data={breadcrumbJsonLd([["Run a validator", "/validator"]])} />

      <ValidatorSetup />

      <FactList
        title="What you get"
        items={[
          "It runs by itself: it starts with the computer, restarts itself and needs no window.",
          "Your key stays on your computer. Nobody else, including ARL, can move your stake.",
          "Your stake stays yours. Withdraw it to your own wallet whenever no job has it locked: one menu choice on Windows, one command on a Mac or Linux.",
          <>
            The first five validators outside the ARL team receive 250 ARL a month for three months,
            the next 25 receive 150 ARL a month, with 1,000 ARL staked. The conditions are in the{" "}
            <Link href={docPath("run-a-validator")} prefetch={false} className={link}>
              full guide
            </Link>
            .
          </>,
        ]}
      />

      <FactList
        title="What you need"
        items={[
          "A computer with Windows, macOS or Linux. Docker and Node.js are needed; on Windows the installer offers to install them.",
          "100 ARL or more for the stake, and a little ETH on Base for gas. A vote costs cents.",
          "Hardware: 2 CPU cores, 4 GB RAM (8 GB is comfortable) and about 10 GB of free disk. No GPU is needed.",
        ]}
      />

      <FactList
        title="Two ways to run, you choose at setup"
        items={[
          "Safe, best for a home computer: your validator checks verification requests only. Nothing is locked, so nothing can be lost when the computer is off.",
          "Full: it also sits on job committees. While it runs it tells the network it is online, and committees are named from the validators running now. Keep the computer on while a job runs: a validator that accepts a job and does not vote in time loses the bond of that job (100 ARL or more).",
        ]}
      />

      <p className="text-[15px] leading-[1.6] text-fg-muted">
        Every detail, and every command underneath:{" "}
        <Link href={docPath("run-a-validator")} prefetch={false} className={link}>
          Run a validator, the full guide
        </Link>
        . Questions:{" "}
        <a href="mailto:team@arlcoin.io" className={link}>
          team@arlcoin.io
        </a>
        .
      </p>
    </PageShell>
  );
}
