import type { Metadata } from "next";
import { getPageSeo } from "@/lib/seo";

const REVALIDATE = 300;

export async function generateMetadata(): Promise<Metadata> {
  const { metadata } = await getPageSeo({
    pageKey: "career",
    fallbackPath: "/career",
    fallbackTitle: "Careers",
    fallbackDescription:
      "Join the team building the future of AI-powered learning. Explore open roles and apply with your CV.",
    revalidate: REVALIDATE,
  });
  return metadata;
}

export default function CareerLayout({ children }: { children: React.ReactNode }) {
  return children;
}
