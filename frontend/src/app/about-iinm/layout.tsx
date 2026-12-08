import type { Metadata } from "next";
import { serverFetch, isDbDown } from "@/lib/serverFetch";
import { brandTitle, brandFromSiteName } from "@/lib/seo";

const REVALIDATE = 300;

/**
 * /about-iinm metadata — previously the page set `document.title` client-side
 * ("About Us | IINM"), which crawlers never saw, and it inherited the root
 * layout's homepage canonical. Now: server metadata from admin SEO settings
 * with a self-canonical.
 */
export async function generateMetadata(): Promise<Metadata> {
  const [site, pageMeta] = await Promise.all([
    serverFetch("/settings/site", REVALIDATE),
    serverFetch("/seo/pages/about_iinm", REVALIDATE),
  ]);

  const baseUrl = site && !isDbDown(site) && (site as any).canonical_base_url
    ? (site as any).canonical_base_url.replace(/\/$/, "")
    : "https://iinmedu.com";
  const siteName = site && !isDbDown(site) && (site as any).site_name || "IINM";
  const brand = brandFromSiteName(siteName);

  const rawTitle = pageMeta && !isDbDown(pageMeta) && (pageMeta as any).seo_title
    ? (pageMeta as any).seo_title
    : "About Us";
  const description = pageMeta && !isDbDown(pageMeta) && (pageMeta as any).seo_description
    ? (pageMeta as any).seo_description
    : "Learn about IINM — our story, mission, founders, leadership team, and how we build AI-ready skills for India's learners.";

  return {
    title: brandTitle(rawTitle, brand),
    description,
    alternates: { canonical: `${baseUrl}/about-iinm` },
    openGraph: {
      title: brandTitle(rawTitle, brand).absolute,
      description,
      type: "website",
      siteName,
      url: `${baseUrl}/about-iinm`,
    },
  };
}

export default function AboutIinmLayout({ children }: { children: React.ReactNode }) {
  return children;
}
