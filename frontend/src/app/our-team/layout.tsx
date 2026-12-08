import type { Metadata } from "next";
import { serverFetch, isDbDown } from "@/lib/serverFetch";
import { buildOrganizationEntity } from "@/lib/schema";
import JsonLd from "@/components/JsonLd";
import { getPageSeo } from "@/lib/seo";

const REVALIDATE = 60; // 1 min revalidation

async function getOurTeamSeo() {
  const cmsData = await serverFetch("/our-team/data", REVALIDATE);
  const data = cmsData && !isDbDown(cmsData) ? (cmsData as any) : null;
  const seo = await getPageSeo({
    pageKey: "our_team",
    fallbackPath: "/our-team",
    fallbackTitle: data?.seo_title || "Our Team & Academic Faculty",
    fallbackDescription:
      data?.seo_description ||
      "Meet the distinguished academic faculty, AI researchers, and veteran industry mentors driving technical education and capstone excellence at IINM.",
    fallbackKeywords: data?.seo_keywords,
    fallbackOgImage: data?.og_image_url,
    revalidate: REVALIDATE,
  });
  return { data, seo };
}

export async function generateMetadata(): Promise<Metadata> {
  const { seo } = await getOurTeamSeo();
  return seo.metadata;
}

export default async function OurTeamLayout({ children }: { children: React.ReactNode }) {
  const [{ seo: { site, baseUrl, siteName, customSchema }, data }, contact, seoSite] = await Promise.all([
    getOurTeamSeo(),
    serverFetch("/contact/settings", REVALIDATE),
    serverFetch("/seo/site", REVALIDATE),
  ]);

  // 1. Institutional Schema — mainEntity built centrally from verified fields.
  const institutionalSchema = {
    "@context": "https://schema.org",
    "@type": "AboutPage",
    "name": data?.seo_title || `Faculty & Leadership Directory — ${siteName}`,
    "url": `${baseUrl}/our-team`,
    "description": data?.seo_description || `Meet the distinguished faculty and industry mentors of ${siteName}.`,
    "mainEntity": {
      ...buildOrganizationEntity({
        baseUrl,
        site: site && !isDbDown(site) ? site : null,
        orgIdentity: seoSite && !isDbDown(seoSite) ? seoSite : null,
        contact: contact && !isDbDown(contact) ? contact : null,
      }),
      "knowsAbout": [
        "Artificial Intelligence Education",
        "Machine Learning Faculty",
        "Cloud Architecture Mentorship",
        "Data Science Capstone Projects",
        "Industry Mentorship in India"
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
      // Fallback gracefully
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
