import type { MetadataRoute } from "next";
import { serverFetch } from "@/lib/serverFetch";

// ── Revalidation: 1 hour ──
const REVALIDATE = 3600;

// Static page path → admin page key in seo_page_meta (include_in_sitemap control)
const STATIC_PAGES: { path: string; pageKey?: string; priority: number; changeFrequency: "daily" | "weekly" | "monthly" | "yearly" | "always" | "hourly" | "never" }[] = [
  { path: "", pageKey: "home", priority: 1.0, changeFrequency: "daily" },
  { path: "/courses", pageKey: "courses_list", priority: 0.9, changeFrequency: "daily" },
  { path: "/micro-courses", priority: 0.9, changeFrequency: "daily" },
  { path: "/blog", pageKey: "blog_list", priority: 0.8, changeFrequency: "daily" },
  { path: "/about-us", pageKey: "about_us", priority: 0.6, changeFrequency: "monthly" },
  { path: "/about-iinm", pageKey: "about_iinm", priority: 0.6, changeFrequency: "monthly" },
  { path: "/mission-vision", priority: 0.8, changeFrequency: "monthly" },
  { path: "/certification", priority: 0.8, changeFrequency: "monthly" },
  { path: "/sample-certificate", priority: 0.8, changeFrequency: "monthly" },
  { path: "/our-team", priority: 0.8, changeFrequency: "monthly" },
  { path: "/contact-us", pageKey: "contact_us", priority: 0.6, changeFrequency: "monthly" },
  { path: "/career", priority: 0.7, changeFrequency: "weekly" },
];

function getBaseUrl(site: any): string {
  if (site?.canonical_base_url) return site.canonical_base_url.replace(/\/$/, "");
  return "https://iinmedu.com";
}

export default async function sitemap(): Promise<MetadataRoute.Sitemap> {
  // Fetch site settings + courses + blogs + static pages + career jobs + admin page meta in parallel
  const [site, coursesData, blogsData, pagesData, careerData, seoPagesData] = await Promise.all([
    serverFetch("/settings/site", REVALIDATE),
    serverFetch("/public/courses?limit=1000", REVALIDATE),
    serverFetch("/blogs?status=published&limit=1000", REVALIDATE),
    serverFetch("/pages/published", REVALIDATE),
    serverFetch("/career/jobs", REVALIDATE),
    serverFetch("/seo/pages", REVALIDATE),
  ]);

  const baseUrl = getBaseUrl(site && !("__dbDown" in site) ? site : null);

  // Admin include_in_sitemap controls per static page (default: include).
  const sitemapExcluded = new Set<string>();
  if (seoPagesData && !("__dbDown" in seoPagesData) && Array.isArray(seoPagesData)) {
    for (const p of seoPagesData) {
      if (p?.page_key && p.include_in_sitemap === false) sitemapExcluded.add(p.page_key);
    }
  }

  const entries: MetadataRoute.Sitemap = [];

  // ── Static pages (respect admin include_in_sitemap) ──
  for (const page of STATIC_PAGES) {
    if (page.pageKey && sitemapExcluded.has(page.pageKey)) continue;
    entries.push({
      url: `${baseUrl}${page.path}`,
      lastModified: new Date(),
      changeFrequency: page.changeFrequency,
      priority: page.priority,
    });
  }

  // ── Courses ──
  // /courses/public/courses returns a flat array (not {items: [...]}), so handle both shapes
  const courseList = coursesData && !("__dbDown" in coursesData)
    ? (Array.isArray(coursesData) ? coursesData : (Array.isArray(coursesData.items) ? coursesData.items : []))
    : [];
  for (const course of courseList) {
    if (!course.slug) continue;
    // Micro courses live under their own canonical route family — never emit
    // a micro slug under /courses/.
    const routeBase = course.course_type === "micro" ? "/micro-courses" : "/courses";
    entries.push({
      url: `${baseUrl}${routeBase}/${course.slug}`,
      lastModified: course.updated_at ? new Date(course.updated_at) : new Date(),
      changeFrequency: "weekly" as const,
      priority: 0.8,
    });
  }

  // ── Blog posts ──
  if (blogsData && !("__dbDown" in blogsData) && Array.isArray(blogsData.items)) {
    for (const post of blogsData.items) {
      if (!post.slug) continue;
      entries.push({
        url: `${baseUrl}/blog/${post.slug}`,
        lastModified: post.updated_at || post.published_at
          ? new Date(post.updated_at || post.published_at!)
          : new Date(),
        changeFrequency: "weekly",
        priority: 0.7,
      });
    }
  }

  // ── Career Job Posts (Auto SEO & AEO Indexed) ──
  const jobList = careerData && !("__dbDown" in careerData)
    ? (Array.isArray(careerData) ? careerData : [])
    : [];
  for (const job of jobList) {
    if (!job.slug) continue;
    entries.push({
      url: `${baseUrl}/career/${job.slug}`,
      lastModified: job.updated_at || job.published_at
        ? new Date(job.updated_at || job.published_at)
        : new Date(),
      changeFrequency: "daily" as const,
      priority: 0.8,
    });
  }

  // ── Static pages ──
  if (pagesData && !("__dbDown" in pagesData) && Array.isArray(pagesData)) {
    for (const pg of pagesData) {
      if (!pg.slug) continue;
      entries.push({
        url: `${baseUrl}/page/${pg.slug}`,
        lastModified: pg.updated_at ? new Date(pg.updated_at) : new Date(),
        changeFrequency: "monthly",
        priority: 0.6,
      });
    }
  }

  return entries;
}
