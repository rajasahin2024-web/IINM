import type { Metadata } from "next";
import { getPageSeo } from "@/lib/seo";

const REVALIDATE = 300;

export async function generateMetadata(): Promise<Metadata> {
  const { metadata } = await getPageSeo({
    pageKey: "courses_list",
    fallbackPath: "/courses",
    fallbackTitle: "Courses",
    fallbackDescription:
      "Explore our AI-powered courses designed to help you master the skills of tomorrow.",
    revalidate: REVALIDATE,
  });
  return metadata;
}

export default function CoursesLayout({ children }: { children: React.ReactNode }) {
  return children;
}
