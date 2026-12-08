import type { Metadata } from "next";
import { serverFetch, isDbDown } from "@/lib/serverFetch";
import { buildOrganizationEntity } from "@/lib/schema";
import JsonLd from "@/components/JsonLd";
import { getPageSeo } from "@/lib/seo";

const REVALIDATE = 60; // 1 min revalidation for instant reflection

async function getMissionVisionSeo() {
  const mvData = await serverFetch("/mission-vision/data", REVALIDATE);
  const data = mvData && !isDbDown(mvData) ? (mvData as any) : null;
  const seo = await getPageSeo({
    pageKey: "mission_vision",
    fallbackPath: "/mission-vision",
    fallbackTitle: data?.seo_title || "Our Mission & Vision",
    fallbackDescription:
      data?.seo_description ||
      "Discover IINM's strategic institutional mission, future vision, statutory accreditations (ISO 9001:2015, MSME), and our 6-pillar objective to empower students with job-ready vocational and technology education.",
    fallbackKeywords: data?.seo_keywords,
    fallbackOgImage: data?.og_image_url,
    revalidate: REVALIDATE,
  });
  return { data, seo };
}

export async function generateMetadata(): Promise<Metadata> {
  const { seo } = await getMissionVisionSeo();
  return seo.metadata;
}

export default async function MissionVisionLayout({ children }: { children: React.ReactNode }) {
  const [{ seo: { site, baseUrl, siteName, customSchema }, data }, contact, seoSite] = await Promise.all([
    getMissionVisionSeo(),
    serverFetch("/contact/settings", REVALIDATE),
    serverFetch("/seo/site", REVALIDATE),
  ]);

  // 1. Institutional Schema — mainEntity built centrally from verified fields.
  const institutionalSchema = {
    "@context": "https://schema.org",
    "@type": "AboutPage",
    "name": data?.seo_title || `Our Mission & Vision — ${siteName}`,
    "url": `${baseUrl}/mission-vision`,
    "description": data?.seo_description || `Institutional Mission, Vision, and Objectives of ${siteName}.`,
    "mainEntity": {
      ...buildOrganizationEntity({
        baseUrl,
        site: site && !isDbDown(site) ? site : null,
        orgIdentity: seoSite && !isDbDown(seoSite) ? seoSite : null,
        contact: contact && !isDbDown(contact) ? contact : null,
      }),
      "slogan": data?.hero_title || "Empowering Potential. Engineering the Future of Skill.",
      "knowsAbout": [
        "Vocational Education",
        "Skill Development",
        "Self-Employment",
        "ISO 9001:2015 Quality Training",
        "MSME Technical Education",
        "Industry Certification"
      ]
    },
  };

  // 2. AEO (Answer Engine Optimization) FAQPage Schema
  let aeoFaqSchema: any = null;
  if (data?.aeo_faqs_json) {
    try {
      const parsedFaqs = JSON.parse(data.aeo_faqs_json);
      if (Array.isArray(parsedFaqs) && parsedFaqs.length > 0) {
        aeoFaqSchema = {
          "@context": "https://schema.org",
          "@type": "FAQPage",
          "mainEntity": parsedFaqs.map((faq: { q?: string; a?: string }) => ({
            "@type": "Question",
            "name": faq.q || "",
            "acceptedAnswer": {
              "@type": "Answer",
              "text": faq.a || ""
            }
          }))
        };
      }
    } catch {
      // Fallback gracefully if json parsing fails
    }
  }

  return (
    <>
      <JsonLd data={customSchema ? [institutionalSchema, customSchema] : institutionalSchema} />
      {aeoFaqSchema && <JsonLd data={aeoFaqSchema} />}
      {children}
    </>
  );
}
