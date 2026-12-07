import Link from "next/link";

import { StudentJoin, TeacherPanel } from "@/site/Classroom.tsx";
import { PageShell } from "@/site/PageShell.tsx";

const link = "text-accent underline underline-offset-4";

/** The teacher panel and the student page of ARL for universities. */
export function Classroom({ role }: { role: "teacher" | "student" }) {
  return role === "teacher" ? (
    <PageShell
      eyebrow="Education · Teacher"
      title="Your courses."
      lead="Sign in with your official university address, open a course and show its code in class. Only students in the room can join, and only you see their results."
    >
      <TeacherPanel />
      <p className="text-[14px] text-fg-muted">
        How it works:{" "}
        <Link className={link} href="/education">
          ARL for universities
        </Link>
        .
      </p>
    </PageShell>
  ) : (
    <PageShell
      eyebrow="Education · Student"
      title="Join your course."
      lead="Use the nickname your teacher gave you. No email, no account and no wallet: hand in a public repository and a commit, and validators re-run its tests."
    >
      <StudentJoin />
    </PageShell>
  );
}
