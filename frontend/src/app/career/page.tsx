import { serverFetch, isDbDown } from "@/lib/serverFetch";
import { redirect } from "next/navigation";
import JsonLd from "@/components/JsonLd";
import CareerListClient from "./CareerListClient";

/**
 * /career — server-rendered careers listing.
 *
 * Settings, open jobs, and categories are fetched on the server so the raw
 * HTML contains the H1, job titles, and links without JS. The ItemList
 * JSON-LD is emitted server-side as well (a listing page must not emit
 * incomplete JobPosting objects — full JobPosting schema lives on detail
 * pages).
 */
export default async function CareerPage({
  searchParams,
}: {
  searchParams: Promise<{ [key: string]: string | string[] | undefined }>;
}) {
  const params = await searchParams;
  const category = typeof params.category === "string" ? params.category : "";
  const tag = typeof params.tag === "string" ? params.tag : "";
  const jobSlug = typeof params.job === "string" ? params.job : "";

  const [settingsData, jobsData, categoriesData, site] = await Promise.all([
    serverFetch("/career/settings", 300),
    serverFetch("/career/jobs", 300),
    serverFetch("/career/categories", 300),
    serverFetch("/settings/site", 300),
  ]);

  if (isDbDown(jobsData)) {
    redirect("/maintenance");
  }

  const initialSettings = settingsData && !isDbDown(settingsData) && !Array.isArray(settingsData) ? settingsData : {};
  const initialJobs = Array.isArray(jobsData) ? jobsData : [];
  const initialCategories = Array.isArray(categoriesData) ? categoriesData : [];

  const baseUrl = site && !isDbDown(site) && (site as any).canonical_base_url
    ? (site as any).canonical_base_url.replace(/\/$/, "")
    : "https://iinmedu.com";

  // ── ItemList of open positions (crawler-visible structured data) ──
  const jobListLd = initialJobs.length > 0 ? {
    "@context": "https://schema.org",
    "@type": "ItemList",
    name: (initialSettings as any)?.hero_title || "Career Opportunities",
    numberOfItems: initialJobs.length,
    itemListElement: initialJobs.map((j: any, i: number) => ({
      "@type": "ListItem",
      position: i + 1,
      url: `${baseUrl}/career/${j.slug}`,
      name: j.title,
    })),
  } : null;

  return (
    <>
      {jobListLd && <JsonLd data={jobListLd} />}
      <CareerListClient
        initialSettings={initialSettings}
        initialJobs={initialJobs}
        initialCategories={initialCategories}
        initialCategory={category}
        initialTag={tag}
        initialJobSlug={jobSlug}
      />
    </>
  );
}
