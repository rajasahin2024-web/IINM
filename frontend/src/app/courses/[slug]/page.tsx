import type { Metadata } from "next";
import { notFound, permanentRedirect } from "next/navigation";
import CourseDetailClient from "./CourseDetailClient";
import { serverFetch, isDbDown } from "@/lib/serverFetch";
import { API_BASE_URL as API } from "@/lib/config";
import JsonLd from "@/components/JsonLd";
import {
  buildBreadcrumbSchema,
  buildFaqSchema,
  htmlToText,
} from "@/lib/schema";

// ── Revalidation: 5 minutes (same as before) ──
const REVALIDATE = 300;

async function fetchCourse(slug: string) {
  try {
    const res = await fetch(`${API}/public/courses/${slug}/extended`, {
      next: { revalidate: REVALIDATE },
    });
    if (!res.ok) return null;
    return await res.json();
  } catch {
    return null;
  }
}

async function fetchCourseFaqs(slug: string) {
  try {
    const res = await fetch(`${API}/public/courses/${slug}/faqs`, {
      next: { revalidate: REVALIDATE },
    });
    if (!res.ok) return [];
    return await res.json();
  } catch {
    return [];
  }
}

export async function generateMetadata({ params }: { params: Promise<{ slug: string }> }): Promise<Metadata> {
  const { slug } = await params;
  const [course, site] = await Promise.all([
    fetchCourse(slug),
    serverFetch("/settings/site", REVALIDATE),
  ]);

  if (!course) {
    return { title: "Course Not Found" };
  }

  const baseUrl = (site && !isDbDown(site) && (site as any).canonical_base_url)
    ? (site as any).canonical_base_url.replace(/\/$/, "")
    : "https://iinmedu.com";
  const siteName = (site && !isDbDown(site) && (site as any).site_name) || "IINM";

  const seoTitle = course.seo_title || course.title;
  const seoDesc = course.seo_description || course.description || "";
  const ogImage = course.thumbnail_url || undefined;

  return {
    title: seoTitle,
    description: seoDesc,
    keywords: course.seo_keywords || undefined,
    alternates: {
      canonical: `${baseUrl}/courses/${slug}`,
    },
    openGraph: {
      title: seoTitle,
      description: seoDesc,
      images: ogImage ? [{ url: ogImage }] : undefined,
      type: "website",
      siteName: siteName,
    },
    twitter: {
      card: "summary_large_image",
    },
  };
}

export default async function CourseDetailPage({ params }: { params: Promise<{ slug: string }> }) {
  const { slug } = await params;
  const [course, faqs, site] = await Promise.all([
    fetchCourse(slug),
    fetchCourseFaqs(slug),
    serverFetch("/settings/site", REVALIDATE),
  ]);

  if (!course) {
    notFound();
  }

  // Micro courses have their own canonical route family — send anyone who
  // lands on the legacy /courses/{slug} URL to the micro landing.
  if (course.course_type === "micro") {
    permanentRedirect(`/micro-courses/${slug}`);
  }

  const baseUrl = (site && !isDbDown(site) && (site as any).canonical_base_url)
    ? (site as any).canonical_base_url.replace(/\/$/, "")
    : "https://iinmedu.com";
  const siteName = (site && !isDbDown(site) && (site as any).site_name) || "IINM";

  // ── Course JSON-LD schema (only verified/accurate data is emitted) ──
  const courseSchema: Record<string, any> = {
    "@context": "https://schema.org",
    "@type": "Course",
    name: course.seo_title || course.title,
    description: course.seo_description || course.description || "",
    url: `${baseUrl}/courses/${slug}`,
  };
  if (course.thumbnail_url) {
    courseSchema.image = course.thumbnail_url;
  }
  if (course.skill_level) {
    courseSchema.educationalLevel = course.skill_level;
  }
  const teaches = htmlToText(course.what_you_will_learn);
  if (teaches) {
    courseSchema.teaches = teaches;
  }
  if (course.is_free) {
    courseSchema.isAccessibleForFree = true;
  }
  // Provider
  courseSchema.provider = {
    "@type": "Organization",
    name: siteName,
    url: baseUrl,
  };
  // Offers (pricing) — availability + landing URL for Rich Results
  if (course.is_free || course.price != null) {
    const price = course.is_free ? 0 : (course.discount_price != null ? course.discount_price : course.price);
    courseSchema.offers = {
      "@type": "Offer",
      price: String(price),
      priceCurrency: course.currency || "INR",
      availability: "https://schema.org/InStock",
      url: `${baseUrl}/courses/${slug}`,
    };
  }
  // Course instance — Google Rich Results requires `courseInstance`
  courseSchema.courseInstance = {
    "@type": "CourseInstance",
    courseMode: "online",
  };
  // Instructors
  if (course.instructors && course.instructors.length > 0) {
    courseSchema.courseInstance.instructor = course.instructors.slice(0, 3).map((inst: any) => ({
      "@type": "Person",
      name: inst.name,
      ...(inst.social_linkedin ? { sameAs: inst.social_linkedin } : {}),
    }));
  }

  // ── FAQPage JSON-LD schema (AEO) ──
  // Merge structured CourseFaq (from /faqs endpoint) with extended.faqs —
  // both render visibly on the page, so the schema matches visible content.
  let allFaqs: any[] = [];
  if (Array.isArray(faqs) && faqs.length > 0) {
    allFaqs = faqs;
  } else if (course.extended?.faqs && Array.isArray(course.extended.faqs)) {
    allFaqs = course.extended.faqs;
  }
  const faqSchema = buildFaqSchema(allFaqs);

  // ── Breadcrumb JSON-LD ──
  const breadcrumbSchema = buildBreadcrumbSchema([
    { name: "Home", url: baseUrl },
    { name: "Courses", url: `${baseUrl}/courses` },
    { name: course.title, url: `${baseUrl}/courses/${slug}` },
  ]);

  return (
    <>
      <JsonLd data={[courseSchema, faqSchema, breadcrumbSchema].filter(Boolean)} />
      <CourseDetailClient slug={slug} initialData={course} />
    </>
  );
}
