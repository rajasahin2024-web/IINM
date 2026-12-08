import React from "react";
import type { Metadata } from "next";
import { redirect } from "next/navigation";
import PublicNavbar from "../components/PublicNavbar";
import HeroSlider from "../components/HeroSlider";
import PartnerSection from "../components/PartnerSection";
import CourseCategoriesSection from "../components/CourseCategoriesSection";
import AIEcosystemSection from "../components/AIEcosystemSection";
import RecentlyLaunchedCourses from "../components/RecentlyLaunchedCourses";
import FounderDeskSection from "../components/FounderDeskSection";
import StudentReelsSection from "../components/StudentReelsSection";
import TrustedLearnersSection from "../components/TrustedLearnersSection";
import PublicFooter from "../components/PublicFooter";
import AnimatedCTASection from "../components/AnimatedCTASection";
import BlogSection from "../components/BlogSection";
import { serverFetch, isDbDown } from "@/lib/serverFetch";
import { stripTitleBrand, brandFromSiteName, normalizeCanonicalPath, parseCustomSchema, type SeoPageMeta } from "@/lib/seo";
import { buildOrganizationSchema, buildWebSiteSchema } from "@/lib/schema";
import JsonLd from "@/components/JsonLd";
import "./home.css";

// ── Revalidation: 5 minutes for all homepage content ──
const REVALIDATE = 300;

// ── Parallel server-side fetch of ALL homepage section data ──
async function fetchHomeData() {
  const [
    site,
    hero,
    partners,
    categories,
    aiSection,
    aiCards,
    recentCourses,
    recentCourseCards,
    founderDesk,
    studentReels,
    learnerReviews,
    ctaSection,
    navbar,
    footerMenu,
    contactSettings,
    blogPosts,
  ] = await Promise.all([
    serverFetch("/settings/site", REVALIDATE),
    serverFetch("/settings/hero", REVALIDATE),
    serverFetch("/settings/partners", REVALIDATE),
    serverFetch("/settings/home-categories", REVALIDATE),
    serverFetch("/settings/ai-ecosystem-section", REVALIDATE),
    serverFetch("/settings/ai-ecosystem-cards", REVALIDATE),
    serverFetch("/settings/home-recent-courses", REVALIDATE),
    serverFetch("/settings/home-recent-course-cards", REVALIDATE),
    serverFetch("/settings/founder-desk", REVALIDATE),
    serverFetch("/settings/student-reels", REVALIDATE),
    serverFetch("/settings/learner-reviews", REVALIDATE),
    serverFetch("/settings/cta-section", REVALIDATE),
    serverFetch("/settings/navbar", REVALIDATE),
    serverFetch("/settings/footer-menu", REVALIDATE),
    serverFetch("/contact/settings", REVALIDATE),
    serverFetch("/blogs?status=published&limit=6", REVALIDATE),
  ]);

  // If ANY fetch indicates DB is down, redirect to maintenance
  if (
    isDbDown(site) ||
    isDbDown(hero) ||
    isDbDown(partners) ||
    isDbDown(categories) ||
    isDbDown(aiSection) ||
    isDbDown(aiCards) ||
    isDbDown(recentCourses) ||
    isDbDown(recentCourseCards) ||
    isDbDown(founderDesk) ||
    isDbDown(studentReels) ||
    isDbDown(learnerReviews) ||
    isDbDown(ctaSection) ||
    isDbDown(navbar) ||
    isDbDown(footerMenu) ||
    isDbDown(contactSettings) ||
    isDbDown(blogPosts)
  ) {
    redirect("/maintenance");
  }

  return {
    site,
    hero: hero?.content ?? null,
    partners: partners?.content ?? null,
    categories,
    aiSection,
    aiCards,
    recentCourses,
    recentCourseCards,
    founderDesk,
    studentReels,
    learnerReviews,
    ctaSection,
    navbar,
    footerMenu,
    contactSettings,
    blogPosts,
  };
}

// ── SEO metadata from DB site settings + SeoPageMeta override ──
export async function generateMetadata(): Promise<Metadata> {
  const [site, pageMeta] = await Promise.all([
    serverFetch("/settings/site", REVALIDATE),
    serverFetch("/seo/pages/home", REVALIDATE),
  ]);
  if (isDbDown(site) || !site) {
    return {
      title: "IINM",
      description: "AI-Powered Connected Learning Platform",
    };
  }
  const baseUrl = site.canonical_base_url
    ? site.canonical_base_url.replace(/\/$/, "")
    : "https://iinmedu.com";
  const siteName = site.site_name || "IINM";
  const meta = pageMeta && !isDbDown(pageMeta) ? pageMeta : null;
  const ogImage = meta?.og_image_url
    ? meta.og_image_url
    : (site.og_image_url || undefined);
  // Raw titles from admin may already end with "| IINM" — strip it so the
  // root template appends the brand exactly once (no "… | IINM | IINM").
  // Suffix/strip use the SHORT brand: site_name may embed a tagline
  // ("IINM | AI Courses, …") which must not leak into title suffixes.
  const brand = brandFromSiteName(siteName);
  const seoTitle = meta?.seo_title || "";
  const cleanTitle = stripTitleBrand(seoTitle, brand);
  const seoDescription = meta?.seo_description || site.meta_description || "AI-Powered Connected Learning Platform";
  // Admin canonical_path override (normalized, falls back to "/").
  const canonicalPath = normalizeCanonicalPath(meta?.canonical_path) || "/";
  // Robots: page-level controls win; fall back to the global default.
  const robotsIndex = meta?.robots_index ?? (site.default_robots_index !== false);
  const robotsFollow = meta?.robots_follow ?? true;
  return {
    title: cleanTitle ? cleanTitle : { absolute: siteName },
    description: seoDescription,
    alternates: {
      canonical: `${baseUrl}${canonicalPath}`,
    },
    robots: {
      index: robotsIndex,
      follow: robotsFollow,
    },
    openGraph: {
      title: cleanTitle ? `${cleanTitle} | ${brand}` : siteName,
      description: seoDescription,
      siteName,
      images: ogImage ? [{ url: ogImage }] : undefined,
      type: "website",
      locale: "en_IN",
      url: `${baseUrl}${canonicalPath}`,
    },
  };
}

export default async function Home() {
  const data = await fetchHomeData();

  // ── JSON-LD structured data for SEO ──
  const site = data.site;
  const baseUrl = site?.canonical_base_url
    ? site.canonical_base_url.replace(/\/$/, "")
    : "https://iinmedu.com";

  // Organization schema is built centrally from verified admin-controlled
  // fields (structured org identity + site settings + contact settings), then
  // the admin override is merged field-by-field (unverified trust claims like
  // aggregateRating are stripped inside the builder).
  const seoSite = await serverFetch("/seo/site", REVALIDATE);
  const seoSiteData = seoSite && !isDbDown(seoSite) ? seoSite : null;
  const orgSchema = buildOrganizationSchema({
    baseUrl,
    site,
    contact: data.contactSettings,
    orgIdentity: seoSiteData,
    overrideJson: seoSiteData?.organization_schema ?? null,
  });
  const websiteSchema = buildWebSiteSchema(baseUrl, site?.site_name);

  // Admin custom page schema (seo_page_meta.schema_json for "home") —
  // rendered in addition to the auto org/website schemas.
  const homeMetaRes = await serverFetch("/seo/pages/home", REVALIDATE);
  const homeCustomSchema = parseCustomSchema(
    homeMetaRes && !isDbDown(homeMetaRes) ? (homeMetaRes as SeoPageMeta) : null
  );

  return (
    <div className="hp-root" style={{ minHeight: "100vh", display: "flex", flexDirection: "column" }}>
      {/* ── SEO JSON-LD ── */}
      <JsonLd data={homeCustomSchema ? [orgSchema, websiteSchema, homeCustomSchema] : [orgSchema, websiteSchema]} />
      {/* ── IMMEDIATE (Above-the-fold) ── */}
      <PublicNavbar
        initialSiteSettings={data.site}
        initialNavbarItems={data.navbar}
        initialContactSettings={data.contactSettings}
      />
      <HeroSlider initialData={data.hero} />
      <PartnerSection initialData={data.partners} />

      {/* ── Below-the-fold sections ──
       * LazySection conditional mount removed: every section now renders in
       * the initial HTML so crawlers/LLM fetchers see the full page without
       * JS. Visual scroll-reveal animations inside each section remain. */}
      <CourseCategoriesSection initialData={data.categories} />

      <AIEcosystemSection
        initialSection={data.aiSection}
        initialCards={data.aiCards}
      />

      <RecentlyLaunchedCourses
        initialSection={data.recentCourses?.section}
        initialCards={data.recentCourseCards}
      />

      <FounderDeskSection initialData={data.founderDesk?.section} />

      <StudentReelsSection
        initialSection={data.studentReels?.section}
        initialReels={data.studentReels?.reels}
      />

      <TrustedLearnersSection
        initialSection={data.learnerReviews?.section}
        initialReviews={data.learnerReviews?.reviews}
      />

      <AnimatedCTASection initialData={data.ctaSection} />

      <BlogSection initialData={data.blogPosts?.items} />

      <PublicFooter
        initialSiteSettings={data.site}
        initialFooterMenu={data.footerMenu}
        initialContactSettings={data.contactSettings}
      />
    </div>
  );
}
