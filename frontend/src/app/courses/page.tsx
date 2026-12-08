import { serverFetch, isDbDown } from "@/lib/serverFetch";
import { redirect } from "next/navigation";
import CoursesListClient from "./CoursesListClient";

/**
 * /courses — server-rendered course catalog.
 *
 * The full public course list is fetched on the server so the raw HTML
 * contains the H1, course titles, prices, and course links without JS
 * (previously this page was client-only and crawlers saw an empty grid).
 * Filtering/sorting/wishlist stay client-side.
 *
 * Reads `?search=` (WebSite SearchAction target) and `?price=` here so the
 * client component can render the filtered catalog directly in SSR HTML.
 */
export default async function CoursesPage({
  searchParams,
}: {
  searchParams: Promise<{ [key: string]: string | string[] | undefined }>;
}) {
  const params = await searchParams;
  const search = typeof params.search === "string" ? params.search : "";
  const price = typeof params.price === "string" ? params.price : "";

  const [coursesData, instructorsData] = await Promise.all([
    serverFetch("/public/courses", 300),
    serverFetch("/public/instructors", 300),
  ]);

  if (isDbDown(coursesData)) {
    redirect("/maintenance");
  }

  const initialCourses = Array.isArray(coursesData) ? coursesData : [];
  const initialInstructors = Array.isArray(instructorsData) ? instructorsData : [];

  return <CoursesListClient
    initialCourses={initialCourses}
    initialInstructors={initialInstructors}
    initialSearch={search}
    initialPriceFilter={price}
  />;
}
