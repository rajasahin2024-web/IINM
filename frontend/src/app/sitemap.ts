import type { MetadataRoute } from "next";
import { serverFetch } from "@/lib/serverFetch";

// ── Revalidation: 1 hour ──
const REVALIDATE = 3600;

// Static page path → admin page key in seo_page_meta (include_in_sitemap / robots_index control)
const STATIC_PAGES: { path: string; pageKey?: string; priority: number; changeFrequency: "daily" | "weekly" | "monthly" | "yearly" | "always" | "hourly" | "never" }[] = [
  { path: "", pageKey: "home", priority: 1.0, changeFrequency: "daily" },
  { path: "/courses", pageKey: "courses_list", priority: 0.9, changeFrequency: "daily" },
  { path: "/micro-courses", pageKey: "micro_courses", priority: 0.9, changeFrequency: "daily" },
  { path: "/blog", pageKey: "blog_list", priority: 0.8, changeFrequency: "daily" },
  { path: "/about-us", pageKey: "about_us", priority: 0.6, changeFrequency: "monthly" },
  { path: "/about-iinm", pageKey: "about_iinm", priority: 0.6, changeFrequency: "monthly" },
  { path: "/mission-vision", pageKey: "mission_vision", priority: 0.8, changeFrequency: "monthly" },
  { path: "/certification", pageKey: "certification", priority: 0.8, changeFrequency: "monthly" },
  { path: "/sample-certificate", pageKey: "sample_certificate", priority: 0.8, changeFrequency: "monthly" },
  { path: "/our-team", pageKey: "our_team", priority: 0.8, changeFrequency: "monthly" },
  { path: "/contact-us", pageKey: "contact_us", priority: 0.6, changeFrequency: "monthly" },
  { path: "/career", pageKey: "career", priority: 0.7, changeFrequency: "weekly" },
  { path: "/admission", pageKey: "admission", priority: 0.7, changeFrequency: "weekly" },
  { path: "/notice", pageKey: "notice", priority: 0.7, changeFrequency: "daily" },
  { path: "/verification", pageKey: "verification", priority: 0.6, changeFrequency: "monthly" },
  { path: "/webinar", pageKey: "webinar", priority: 0.6, changeFrequency: "weekly" },
];

// ── Smoke/test exclusion (mirrors the backend IIN-188 guard) ──
// Sitemap must never list smoke/test artifacts even if upstream data slips through.
const SMOKE_TOKEN_RE = /(?:^|[-_ ])(smoke|microsmoke|smoketest)(?:[-_ ]|$)/i;
const SMOKE_PREFIX_RE = /^(smoke|microsmoke|smoketest|test)/i;

function isSmokeOrTest(title?: string | null, slug?: string | null): boolean {
  const t = (title || "").trim();
  const s = (slug || "").trim();
  return Boolean(SMOKE_TOKEN_RE.test(t) || SMOKE_TOKEN_RE.test(s) || SMOKE_PREFIX_RE.test(t) || SMOKE_PREFIX_RE.test(s));
}

/**
 * Real lastmod from the first available timestamp, or undefined when unknown.
 * Per the approved plan: never fabricate "now" as lastmod — omit instead.
 */
function lastmodFrom(...timestamps: (string | null | undefined)[]): Date | undefined {
  for (const ts of timestamps) {
    if (ts) {
      const d = new Date(ts);
      if (!isNaN(d.getTime())) return d;
    }
  }
  return undefined;
}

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

  // Admin indexing controls per static page (default: include).
  // A page is excluded when include_in_sitemap=false OR when it is set noindex
  // (robots_index=false) — noindex URLs must not appear in the sitemap.
  const sitemapExcluded = new Set<string>();
  if (seoPagesData && !("__dbDown" in seoPagesData) && Array.isArray(seoPagesData)) {
    for (const p of seoPagesData) {
      if (!p?.page_key) continue;
      if (p.include_in_sitemap === false || p.robots_index === false) sitemapExcluded.add(p.page_key);
    }
  }

  const entries: MetadataRoute.Sitemap = [];

  // ── Static pages (respect admin include_in_sitemap / robots_index) ──
  // No DB-tracked content timestamp exists for these routes, so lastmod is
  // omitted instead of faking the current date (audit fix #6).
  for (const page of STATIC_PAGES) {
    if (page.pageKey && sitemapExcluded.has(page.pageKey)) continue;
    entries.push({
      url: `${baseUrl}${page.path}`,
      changeFrequency: page.changeFrequency,
      priority: page.priority,
    });
  }

  // ── Courses ──
  // /public/courses returns a flat array (not {items: [...]}), so handle both shapes
  const courseList = coursesData && !("__dbDown" in coursesData)
    ? (Array.isArray(coursesData) ? coursesData : (Array.isArray(coursesData.items) ? coursesData.items : []))
    : [];
  for (const course of courseList) {
    if (!course.slug || isSmokeOrTest(course.title, course.slug)) continue;
    // Micro courses live under their own canonical route family — never emit
    // a micro slug under /courses/.
    const routeBase = course.course_type === "micro" ? "/micro-courses" : "/courses";
    entries.push({
      url: `${baseUrl}${routeBase}/${course.slug}`,
      lastModified: lastmodFrom(course.updated_at),
      changeFrequency: "weekly" as const,
      priority: 0.8,
    });
  }

  // ── Blog posts ──
  if (blogsData && !("__dbDown" in blogsData) && Array.isArray(blogsData.items)) {
    for (const post of blogsData.items) {
      if (!post.slug || isSmokeOrTest(post.title, post.slug)) continue;
      entries.push({
        url: `${baseUrl}/blog/${post.slug}`,
        lastModified: lastmodFrom(post.updated_at, post.published_at),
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
    if (!job.slug || isSmokeOrTest(job.title, job.slug)) continue;
    entries.push({
      url: `${baseUrl}/career/${job.slug}`,
      lastModified: lastmodFrom(job.updated_at, job.published_at),
      changeFrequency: "daily" as const,
      priority: 0.8,
    });
  }

  // ── CMS pages ──
  if (pagesData && !("__dbDown" in pagesData) && Array.isArray(pagesData)) {
    for (const pg of pagesData) {
      if (!pg.slug || pg.show_in_sitemap === false || isSmokeOrTest(pg.title, pg.slug)) continue;
      entries.push({
        url: `${baseUrl}/page/${pg.slug}`,
        lastModified: lastmodFrom(pg.updated_at),
        changeFrequency: "monthly",
        priority: 0.6,
      });
    }
  }

  return entries;
}
