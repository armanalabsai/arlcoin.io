import type { Metadata } from "next";

import { breadcrumbJsonLd } from "@/content/seo.ts";
import { OG_IMAGE } from "@/content/site.ts";
import { JsonLd } from "@/site/JsonLd.tsx";
import { FactList, PageShell } from "@/site/PageShell.tsx";
import { VerificationProof } from "@/site/VerificationProof.tsx";

const title = "Verify AI-written code · ARL Protocol";
const description =
  "Your AI says the code works or the total is right. Have it checked: staked validators re-run the tests or recompute the figure and sign the result.";

export const metadata: Metadata = {
  title,
  description,
  alternates: { canonical: "/verify" },
  openGraph: { title, description, url: "/verify", images: [OG_IMAGE] },
};

export default function VerifyPage() {
  return (
    <PageShell
      eyebrow="Verify"
      title="Did the AI really finish the job?"
      lead="An assistant can say the tests pass. Here the claim is checked instead of believed: independent validators with ARL at stake re-run the tests at the exact commit and sign what they got. A figure from a spreadsheet export is checked the same way. The page of a request is its proof, and anyone can open it."
      wide
    >
      <JsonLd data={breadcrumbJsonLd([["Verify", "/verify"]])} />

      <VerificationProof />

      <FactList
        title="What is checked, and what is not"
        items={[
          "The claim is exact: the tests of this repository pass at this commit. The commit id pins the code, so nothing can be swapped after the check.",
          "Each validator clones the commit and runs the tests in an isolated container without network. A run with no test at all does not pass.",
          "A signature counts only from a validator with ARL staked on the ARL evaluator on Base; two must agree. The stake is read from the chain when you open the page.",
          "Only what can be re-run is checked. Whether the tests are good tests, or an answer is wise, stays a human judgement.",
          "Figures work the same way: name a CSV file by its link and fingerprint, state a total, an average or a row count, and validators recompute it from that exact file.",
          "From an assistant: add https://arlcoin.io/mcp as a connector and ask it to verify its work; it calls arl_request_verification and arl_get_verification.",
        ]}
      />
    </PageShell>
  );
}
