import { serverFetch, isDbDown } from "@/lib/serverFetch";
import { redirect } from "next/navigation";
import MicroCoursesClient from "./MicroCoursesClient";

/**
 * /micro-courses — server-rendered micro course catalog.
 * The micro course list is fetched on the server so the raw HTML contains
 * the H1, course titles, and links without JS.
 */
export default async function MicroCoursesPage() {
  const coursesData = await serverFetch("/public/courses?course_type=micro", 300);

  if (isDbDown(coursesData)) {
    redirect("/maintenance");
  }

  const initialCourses = Array.isArray(coursesData) ? coursesData : [];

  return <MicroCoursesClient initialCourses={initialCourses} />;
}
