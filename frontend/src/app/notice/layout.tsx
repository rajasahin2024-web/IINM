import type { Metadata } from "next";
import { getPageSeo } from "@/lib/seo";

const REVALIDATE = 120;

export async function generateMetadata(): Promise<Metadata> {
  const { metadata } = await getPageSeo({
    pageKey: "notice",
    fallbackPath: "/notice",
    fallbackTitle: "Official Notices & Circulars",
    fallbackDescription:
      "Stay updated with official institutional announcements, examination circulars, academic schedules, admission updates, and event notifications from IINM.",
    revalidate: REVALIDATE,
  });
  return metadata;
}

export default function NoticeLayout({ children }: { children: React.ReactNode }) {
  return children;
}
