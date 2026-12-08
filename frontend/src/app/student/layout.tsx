import type { Metadata } from "next";
import StudentShell from "./StudentShell";

// Private authenticated student area — never index.
export const metadata: Metadata = {
  title: "Student Portal",
  robots: { index: false, follow: false },
};

export default function StudentLayout({ children }: { children: React.ReactNode }) {
  return <StudentShell>{children}</StudentShell>;
}
