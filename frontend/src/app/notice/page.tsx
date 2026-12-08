import { serverFetch, isDbDown } from "@/lib/serverFetch";
import { redirect } from "next/navigation";
import NoticeBoardClient from "./NoticeBoardClient";

/**
 * /notice — server-rendered notice board.
 * Active notices and categories are fetched on the server so the raw HTML
 * contains the H1, notice titles, excerpts, and dates without JS
 * (previously crawlers only saw the Suspense "Loading…" fallback).
 */
export default async function NoticePage({
  searchParams,
}: {
  searchParams: Promise<{ [key: string]: string | string[] | undefined }>;
}) {
  const params = await searchParams;
  const noticeId = typeof params.id === "string" ? params.id : "";

  const [noticesData, categoriesData] = await Promise.all([
    serverFetch("/notices/public?limit=100", 120),
    serverFetch("/notices/categories", 120),
  ]);

  if (isDbDown(noticesData)) {
    redirect("/maintenance");
  }

  const initialNotices = noticesData && !isDbDown(noticesData) && Array.isArray((noticesData as any).items)
    ? (noticesData as any).items
    : [];
  const initialCategories = Array.isArray(categoriesData) ? categoriesData : [];

  return (
    <NoticeBoardClient
      initialNotices={initialNotices}
      initialCategories={initialCategories}
      initialNoticeId={noticeId}
    />
  );
}
