import type { Metadata } from "next";
import Link from "next/link";

import { breadcrumbJsonLd } from "@/content/seo.ts";
import { OG_IMAGE } from "@/content/site.ts";
import { JsonLd } from "@/site/JsonLd.tsx";
import { FactList, PageShell } from "@/site/PageShell.tsx";

const title = "ARL for universities: a free academic program · ARL Protocol";
const description =
  "A free program for computer science departments, labs and student clubs: verified code assignments, a real teaching case and a validator for research.";

export const metadata: Metadata = {
  title,
  description,
  alternates: { canonical: "/education" },
  openGraph: { title, description, url: "/education", images: [OG_IMAGE] },
};

const link = "text-accent underline underline-offset-4";

export default function EducationPage() {
  return (
    <PageShell
      eyebrow="Education"
      title="ARL for universities, free."
      lead="A program for computer science and AI departments, research labs and student clubs. Check that code really passes its tests, teach verification on a public blockchain with real data, and run a validator for research. No fee, no contract, no student data."
    >
      <JsonLd data={breadcrumbJsonLd([["Education", "/education"]])} />

      <FactList
        title="What a department gets"
        items={[
          "Verified assignments: a student hands in a public repository and a commit. Independent validators re-run the tests in an isolated container and sign the result, and the teacher opens one link to see whether the tests pass at that exact commit.",
          "A teaching case: open contracts on Base, a public verification queue and the Trust Explorer show escrow, staking and verification end to end, with real transactions to read.",
          "A validator for a lab: a research group can run an ARL validator on an ordinary computer and study how independent re-execution and voting work from the inside. It starts in observe mode, with no stake and no key: it re-runs real requests and logs the verdict it would give. A lab that has run it regularly for a month can ask us about a stake loan to vote; the request must come from a faculty member's official university address.",
          "Help from the team, in writing, at team@arlcoin.io: setup, course material and questions.",
        ]}
      />

      <FactList
        title="For teachers: four steps"
        items={[
          <>
            Sign in at{" "}
            <Link href="/education/teacher" className={link}>
              the teacher page
            </Link>{" "}
            with your university email address. You get a one-time sign-in link; there is no
            password.
          </>,
          "Create a course and press Open for joining for the length of the class. A QR code and a six-character code appear; show them on the projector. The code changes every 30 seconds and stops working when the class ends, so only people in the room can join.",
          "Students scan the code, pick the nickname you give them and hand in their repository and commit. No account, no email, no personal data.",
          "Your panel shows each student's hand-ins and whether the tests passed, with a link to the signed result. Only you see your course.",
        ]}
      />

      <FactList
        title="What we ask, and what we do not"
        items={[
          "There is no fee and nothing to sign. A department can stop at any time.",
          "We collect no student data. A check only sees the public repository and commit it is given.",
          "A university appears on this site only with its written OK.",
        ]}
      />

      <p className="text-[15px] leading-[1.6] text-fg-muted">
        Try it now:{" "}
        <Link href="/verify" className={link}>
          verify a repository
        </Link>
        , read{" "}
        <Link href="/validator" className={link}>
          how to run a validator
        </Link>{" "}
        or open the{" "}
        <Link href="/explorer" className={link}>
          Trust Explorer
        </Link>
        . To join, write to{" "}
        <a href="mailto:team@arlcoin.io?subject=ARL%20for%20universities" className={link}>
          team@arlcoin.io
        </a>
        .
      </p>
    </PageShell>
  );
}
