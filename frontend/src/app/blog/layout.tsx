import type { Metadata } from "next";
import { getPageSeo } from "@/lib/seo";

const REVALIDATE = 300;

export async function generateMetadata(): Promise<Metadata> {
  const { metadata } = await getPageSeo({
    pageKey: "blog_list",
    fallbackPath: "/blog",
    fallbackTitle: "Blog",
    fallbackDescription: "Read the latest articles on AI, programming, and learning.",
    revalidate: REVALIDATE,
  });
  return metadata;
}

export default function BlogLayout({ children }: { children: React.ReactNode }) {
  return children;
}
