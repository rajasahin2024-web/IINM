/**
 * seo.ts — shared SEO helpers for titles, metadata and the admin SEO
 * control-plane wiring (IIN-183 Task 2).
 *
 * The root layout applies the `title.template` (`%s | SiteName`) to every
 * page title. Page-level titles that already contain the brand produced
 * duplicated suffixes like "Careers | IINM | IINM". Strip the brand from the
 * raw title before the template (or a manual composition) appends it once.
 */

import type { Metadata } from "next";
import { serverFetch, isDbDown } from "./serverFetch";

/** Escape a string for safe use inside a RegExp. */
function escapeRegExp(value: string): string {
  return value.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
}

/**
 * Remove trailing "| Brand" occurrences (case-insensitive) from a raw title.
 * "Courses | IINM" -> "Courses"; "IINM" -> "".
 */
export function stripTitleBrand(title: string | null | undefined, brand: string): string {
  const raw = (title || "").trim();
  if (!raw || !brand) return raw;
  const brandPattern = new RegExp(`\\s*\\|\\s*${escapeRegExp(brand)}\\s*$`, "i");
  let out = raw;
  // Guard against pathological input with a bounded loop.
  for (let i = 0; i < 5 && brandPattern.test(out); i++) {
    out = out.replace(brandPattern, "").trim();
  }
  return out;
}

/**
 * Short brand for title suffixes. The admin `site_name` may embed a tagline
 * ("IINM | AI Courses, Automation Training & …") — using it verbatim in the
 * title template made every page title carry the whole tagline (audit L1).
 * The brand is the first "|"-separated segment: "IINM | AI Courses, …" → "IINM".
 */
export function brandFromSiteName(siteName: string | null | undefined): string {
  const raw = (siteName || "").trim();
  if (!raw) return "IINM";
  const pipe = raw.indexOf(" | ");
  const brand = pipe > 0 ? raw.slice(0, pipe).trim() : raw;
  return brand || raw;
}

/**
 * Compose a final page title: strip any duplicate brand suffix from the raw
 * title, then append "| Brand" exactly once. Returns a `{ absolute }` object
 * so the root layout template cannot append a second suffix.
 *
 *   brandTitle("Careers | IINM", "IINM") -> { absolute: "Careers | IINM" }
 *   brandTitle("Courses", "IINM")        -> { absolute: "Courses | IINM" }
 */
export function brandTitle(
  title: string | null | undefined,
  brand: string
): { absolute: string } {
  let clean = stripTitleBrand(title, brand);
  for (const alias of ["Indian Institute of New Media (IINM)", "Indian Institute of New Media"]) {
    clean = stripTitleBrand(clean, alias);
  }
  return { absolute: clean ? `${clean} | ${brand}` : brand };
}

// ═══════════════════════════════════════════════════════════════
//  Admin SEO control-plane wiring (IIN-183 Task 2)
//  Merges global site settings + per-page admin meta into public
//  metadata, canonical URLs, robots directives and custom JSON-LD.
// ═══════════════════════════════════════════════════════════════

export interface SeoSiteSettings {
  site_name?: string | null;
  canonical_base_url?: string | null;
  og_image_url?: string | null;
  default_robots_index?: boolean | null;
  [key: string]: unknown;
}

export interface SeoPageMeta {
  page_key?: string;
  seo_title?: string | null;
  seo_description?: string | null;
  seo_keywords?: string | null;
  canonical_path?: string | null;
  og_image_url?: string | null;
  schema_json?: string | null;
  robots_index?: boolean | null;
  robots_follow?: boolean | null;
  include_in_sitemap?: boolean | null;
  include_in_llms?: boolean | null;
  schema_enabled?: boolean | null;
  meta_updated_at?: string | null;
  [key: string]: unknown;
}

/** Canonical base URL from site settings, falling back to the apex domain. */
export function seoBaseUrl(site: SeoSiteSettings | null | undefined): string {
  return site?.canonical_base_url
    ? site.canonical_base_url.replace(/\/$/, "")
    : "https://iinmedu.com";
}

/** Mirror of the backend canonical-path normalization (defensive). */
export function normalizeCanonicalPath(
  raw: string | null | undefined
): string | null {
  if (!raw) return null;
  let path = raw.trim();
  if (!path) return null;
  if (/^https?:\/\//i.test(path)) {
    try {
      path = new URL(path).pathname || "/";
    } catch {
      return null;
    }
  }
  if (!path.startsWith("/")) path = "/" + path;
  path = path.replace(/\/{2,}/g, "/").split("?")[0].split("#")[0];
  if (path !== "/" && path.endsWith("/")) path = path.replace(/\/+$/, "") || "/";
  return path.includes("..") ? null : path;
}

/**
 * Parse the admin custom schema_json for a page. Returns null when unset,
 * disabled via schema_enabled, or invalid — invalid JSON never breaks the
 * public page (backend rejects invalid saves; this is the safety net).
 */
export function parseCustomSchema(
  meta: SeoPageMeta | null | undefined
): object | object[] | null {
  if (!meta || meta.schema_enabled === false) return null;
  const raw = meta.schema_json;
  if (!raw || !raw.trim()) return null;
  try {
    const parsed = JSON.parse(raw);
    if (Array.isArray(parsed)) {
      return parsed.every((item) => item && typeof item === "object" && !Array.isArray(item))
        ? parsed
        : null;
    }
    return parsed && typeof parsed === "object" ? parsed : null;
  } catch {
    return null;
  }
}

export interface PageSeoOptions {
  /** Admin page key, e.g. "courses_list", "contact_us", "home". */
  pageKey: string;
  /** Default canonical path when the admin has not set canonical_path. */
  fallbackPath: string;
  /** Default title/description when the admin has not set them. */
  fallbackTitle: string;
  fallbackDescription: string;
  /** Optional content-managed fallbacks used before global site metadata. */
  fallbackKeywords?: string | null;
  fallbackOgImage?: string | null;
  /** ISR revalidate window in seconds (default 300). */
  revalidate?: number;
}

export interface PageSeoResult {
  site: SeoSiteSettings | null;
  meta: SeoPageMeta | null;
  baseUrl: string;
  siteName: string;
  canonicalUrl: string;
  /** Parsed admin custom schema (schema_json) or null. */
  customSchema: object | object[] | null;
  /** Ready-to-spread Next.js Metadata built from the merged settings. */
  metadata: Metadata;
}

/**
 * Single server-side merge point for global SEO settings + per-page admin
 * meta. Consumes the previously-unused admin fields:
 * - `canonical_path` → alternates.canonical (normalized, absolute)
 * - `schema_json` (+ `schema_enabled`) → customSchema for <JsonLd>
 * - `robots_index` / `robots_follow` → metadata.robots
 * - `og_image_url` (page) overrides the global OG image
 */
export async function getPageSeo(opts: PageSeoOptions): Promise<PageSeoResult> {
  const revalidate = opts.revalidate ?? 300;
  const [siteRes, metaRes] = await Promise.all([
    serverFetch("/settings/site", revalidate),
    serverFetch(`/seo/pages/${opts.pageKey}`, revalidate),
  ]);

  const site: SeoSiteSettings | null =
    siteRes && !isDbDown(siteRes) ? (siteRes as SeoSiteSettings) : null;
  const meta: SeoPageMeta | null =
    metaRes && !isDbDown(metaRes) ? (metaRes as SeoPageMeta) : null;

  const baseUrl = seoBaseUrl(site);
  const siteName = site?.site_name || "IINM";

  const canonicalPath =
    normalizeCanonicalPath(meta?.canonical_path) ||
    normalizeCanonicalPath(opts.fallbackPath) ||
    "/";
  const canonicalUrl = `${baseUrl}${canonicalPath === "/" ? "/" : canonicalPath}`;

  // Title duplication fix: admin titles may already end with "| IINM" —
  // strip the brand, then append it exactly once via an `absolute` title so
  // the root layout template cannot add a second suffix. The suffix uses the
  // SHORT brand (site_name may embed a long tagline after "|").
  const brand = brandFromSiteName(siteName);
  const rawTitle = meta?.seo_title || opts.fallbackTitle;
  const titleMeta = brandTitle(rawTitle, brand);
  const description = meta?.seo_description || opts.fallbackDescription;
  const ogImageRaw = meta?.og_image_url || opts.fallbackOgImage || site?.og_image_url || null;
  const ogImage = ogImageRaw && /^https?:\/\//i.test(ogImageRaw) ? ogImageRaw : null;

  // Robots: page-level controls win; fall back to the global default.
  const globalIndex = site?.default_robots_index !== false;
  const robotsIndex = meta?.robots_index ?? globalIndex;
  const robotsFollow = meta?.robots_follow ?? true;

  const keywords = meta?.seo_keywords || opts.fallbackKeywords || null;

  const metadata: Metadata = {
    title: titleMeta,
    description,
    ...(keywords ? { keywords } : {}),
    alternates: { canonical: canonicalUrl },
    robots: {
      index: robotsIndex,
      follow: robotsFollow,
    },
    openGraph: {
      title: titleMeta.absolute,
      description,
      type: "website",
      siteName,
      url: canonicalUrl,
      images: ogImage ? [{ url: ogImage, width: 1200, height: 630 }] : undefined,
    },
    twitter: {
      card: "summary_large_image",
      title: titleMeta.absolute,
      description,
    },
  };

  return {
    site,
    meta,
    baseUrl,
    siteName,
    canonicalUrl,
    customSchema: parseCustomSchema(meta),
    metadata,
  };
}
