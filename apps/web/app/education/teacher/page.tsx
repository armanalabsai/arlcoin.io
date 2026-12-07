import type { Metadata } from "next";

import { Classroom } from "@/site/ClassroomPages.tsx";

export const metadata: Metadata = {
  title: "Teacher panel · ARL for universities",
  description:
    "Open a course, show its class code in the room and see whether your students' tests pass.",
  alternates: { canonical: "/education/teacher" },
  robots: { index: false, follow: true },
};

export default function TeacherPage() {
  return <Classroom role="teacher" />;
}
