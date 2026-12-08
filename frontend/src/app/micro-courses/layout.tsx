import type { Metadata } from "next";
import { getPageSeo } from "@/lib/seo";
import { serverFetch, isDbDown } from "@/lib/serverFetch";
import { buildItemListSchema } from "@/lib/schema";
import JsonLd from "@/components/JsonLd";

const REVALIDATE = 300;
// Cap the ItemList so the catalog schema stays a reasonable payload size.
const ITEMLIST_LIMIT = 50;

export async function generateMetadata(): Promise<Metadata> {
  const { metadata } = await getPageSeo({
    pageKey: "micro_courses",
    fallbackPath: "/micro-courses",
    fallbackTitle: "Micro Courses",
    fallbackDescription:
      "Short, focused micro courses — learn one skill fast with instant access after purchase.",
    revalidate: REVALIDATE,
  });
  return metadata;
}

/**
 * Server-rendered ItemList catalog schema for the micro-courses listing.
 */
export default async function MicroCoursesLayout({ children }: { children: React.ReactNode }) {
  const [{ site, baseUrl, siteName }, courses] = await Promise.all([
    getPageSeo({
      pageKey: "micro_courses",
      fallbackPath: "/micro-courses",
      fallbackTitle: "Micro Courses",
      fallbackDescription: "Short, focused micro courses.",
      revalidate: REVALIDATE,
    }),
    serverFetch("/public/courses?course_type=micro", REVALIDATE),
  ]);

  const list = Array.isArray(courses) ? courses : [];
  const itemList = buildItemListSchema(
    `${siteName} Micro Course Catalog`,
    list
      .filter((c: any) => c?.slug && c?.title)
      .slice(0, ITEMLIST_LIMIT)
      .map((c: any) => ({ name: c.title, url: `${baseUrl}/micro-courses/${c.slug}` }))
  );

  return (
    <>
      {itemList && <JsonLd data={itemList} />}
      {children}
    </>
  );
}
