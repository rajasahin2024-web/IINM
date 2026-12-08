import type { Metadata } from "next";
import { notFound, redirect } from "next/navigation";
import BlogDetailClient from "./BlogDetailClient";
import { API_BASE_URL as API } from "@/lib/config";
import { serverFetch } from "@/lib/serverFetch";
import { absoluteUrl, countWords, htmlToText } from "@/lib/schema";
import { stripTitleBrand, brandFromSiteName } from "@/lib/seo";
import JsonLd from "@/components/JsonLd";

/**
 * Fetch a blog post by slug (full API response: post + rating + author).
 * - `data: null, dbDown: false` → slug does not exist → the page returns a
 *   real HTTP 404 (never a soft-404: HTTP 200 + empty client shell).
 * - `dbDown: true` → backend/DB unreachable (503 or network error) → the
 *   page redirects to /maintenance instead of emitting a false 404 for a
 *   post that actually exists.
 */
async function fetchPost(slug: string): Promise<{ data: any | null; dbDown: boolean }> {
  try {
    const res = await fetch(`${API}/blogs/slug/${slug}`, {
      next: { revalidate: 300 }, // ISR: 5-min cache; comments/ratings stay fresh via client fetch
    });
    if (res.status === 503) return { data: null, dbDown: true };
    if (!res.ok) return { data: null, dbDown: false };
    const data = await res.json();
    return { data, dbDown: false };
  } catch {
    return { data: null, dbDown: true };
  }
}

export async function generateMetadata({ params }: { params: Promise<{ slug: string }> }): Promise<Metadata> {
  const { slug } = await params;
  const { data, dbDown } = await fetchPost(slug);
  if (dbDown) redirect("/maintenance");
  if (!data?.post) notFound();
  const post = data.post;
  const site = await serverFetch("/settings/site", 300);
  const baseUrl = (site && !("__dbDown" in site) && (site as any).canonical_base_url)
    ? (site as any).canonical_base_url.replace(/\/$/, "")
    : "https://iinmedu.com";
  const seoSite = await serverFetch("/seo/site", 300);
  const twitterHandle = seoSite && !("__dbDown" in seoSite) && (seoSite as any).twitter_handle
    ? ((seoSite as any).twitter_handle as string).replace(/^@/, "")
    : null;
  const seoTitle = post?.seo_title || post?.title;
  const seoDesc = post?.seo_description || post?.excerpt || "Read the latest articles on AI, programming, and learning.";
  const keywordSet = new Set<string>();
  (post?.seo_keywords || "").split(",").forEach((k: string) => { const t = k.trim(); if (t) keywordSet.add(t); });
  (post?.tags || "").split(",").forEach((k: string) => { const t = k.trim(); if (t) keywordSet.add(t); });
  const siteName = (site as any)?.site_name || "IINM";
  const brand = brandFromSiteName(siteName);
  const cleanTitle = stripTitleBrand(seoTitle, brand);
  return {
    // Compose manually with `absolute` so the root template can't append a
    // second "| IINM" after the "| … Blog" suffix.
    title: { absolute: seoTitle ? `${cleanTitle} | ${brand} Blog` : `${brand} Blog` },
    description: seoDesc,
    keywords: keywordSet.size ? Array.from(keywordSet) : undefined,
    alternates: {
      canonical: `${baseUrl}/blog/${slug}`,
    },
    openGraph: {
      title: seoTitle || post?.title || "IINM Blog",
      description: seoDesc,
      type: "article",
      url: `${baseUrl}/blog/${slug}`,
      publishedTime: post?.published_at || undefined,
      modifiedTime: post?.updated_at || undefined,
      authors: post?.author_name ? [post.author_name] : undefined,
      section: post?.category_name || undefined,
      tags: post?.tags ? post.tags.split(",").map((t: string) => t.trim()).filter(Boolean) : undefined,
      images: post?.featured_image ? [{ url: post.featured_image, width: 1200, height: 630, alt: post.title }] : undefined,
    },
    twitter: {
      card: "summary_large_image",
      site: twitterHandle ? `@${twitterHandle}` : undefined,
      creator: twitterHandle ? `@${twitterHandle}` : undefined,
      title: seoTitle || post?.title || "IINM Blog",
      description: seoDesc,
      images: post?.featured_image ? [post.featured_image] : undefined,
    },
  };
}

export default async function BlogDetailPage({ params }: { params: Promise<{ slug: string }> }) {
  const { slug } = await params;
  // Fetch once on the server and pass down — the client no longer re-fetches
  // the same post, eliminating a redundant request + loading flash.
  const { data, dbDown } = await fetchPost(slug);
  // Backend/DB outage → maintenance page, never a false 404 for real content.
  if (dbDown) redirect("/maintenance");
  // Unknown slug → real HTTP 404 via the branded not-found page.
  if (!data?.post) notFound();
  // Full API response (post + rating + author) — the client reads more than
  // just `post` from initialData.
  const initialData = data;
  const site = await serverFetch("/settings/site", 300);
  const baseUrl = (site && !("__dbDown" in site) && (site as any).canonical_base_url)
    ? (site as any).canonical_base_url.replace(/\/$/, "")
    : "https://iinmedu.com";
  const post = initialData?.post;

  // ── Article JSON-LD ──
  const articleSchema: Record<string, any> = {
    "@context": "https://schema.org",
    "@type": "BlogPosting",
    headline: post?.seo_title || post?.title || "Untitled",
    description: post?.seo_description || post?.excerpt || "",
    url: `${baseUrl}/blog/${slug}`,
    inLanguage: "en",
    isAccessibleForFree: true,
    mainEntityOfPage: { "@type": "WebPage", "@id": `${baseUrl}/blog/${slug}` },
  };
  if (post?.category_name) {
    articleSchema.articleSection = post.category_name;
  }
  if (post?.tags) {
    const tagList = String(post.tags).split(",").map((t: string) => t.trim()).filter(Boolean);
    if (tagList.length) articleSchema.about = tagList.map((t: string) => ({ "@type": "Thing", name: t }));
  }
  // wordCount helps AEO/answer engines understand article depth — computed
  // from the real content, never approximated.
  const bodyText = htmlToText(post?.content);
  const wordCount = countWords(bodyText);
  if (wordCount > 0) {
    articleSchema.wordCount = wordCount;
  }
  if (post?.seo_keywords) {
    articleSchema.keywords = post.seo_keywords;
  }
  if (post?.featured_image) {
    articleSchema.image = { "@type": "ImageObject", url: post.featured_image, caption: post.title };
  }
  if (post?.published_at) {
    articleSchema.datePublished = post.published_at;
  }
  if (post?.updated_at) {
    articleSchema.dateModified = post.updated_at;
  }
  if (post?.author_name) {
    articleSchema.author = {
      "@type": "Person",
      name: post.author_name,
      ...(post.author_avatar ? { image: post.author_avatar } : {}),
    };
  }
  // Publisher logo: admin-controlled logo when set, else the bundled fallback.
  const publisherLogo = absoluteUrl((site as any)?.logo_url, baseUrl) || `${baseUrl}/logo.png`;
  articleSchema.publisher = {
    "@type": "Organization",
    name: (site as any)?.site_name || "IINM",
    logo: {
      "@type": "ImageObject",
      url: publisherLogo,
    },
  };

  // ── Breadcrumb JSON-LD ──
  const breadcrumbSchema = {
    "@context": "https://schema.org",
    "@type": "BreadcrumbList",
    itemListElement: [
      { "@type": "ListItem", position: 1, name: "Home", item: baseUrl },
      { "@type": "ListItem", position: 2, name: "Blog", item: `${baseUrl}/blog` },
      { "@type": "ListItem", position: 3, name: post?.title || "Article", item: `${baseUrl}/blog/${slug}` },
    ],
  };

  return (
    <>
      <JsonLd data={[articleSchema, breadcrumbSchema]} />
      <BlogDetailClient slug={slug} initialData={initialData} articleUrl={`${baseUrl}/blog/${slug}`} />
    </>
  );
}
