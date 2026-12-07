import type { Metadata } from "next";

import { Classroom } from "@/site/ClassroomPages.tsx";

export const metadata: Metadata = {
  title: "Join a course · ARL for universities",
  description:
    "Join your course with the code shown in class and hand in a repository and a commit.",
  alternates: { canonical: "/education/join" },
  robots: { index: false, follow: true },
};

export default function JoinPage() {
  return <Classroom role="student" />;
}
