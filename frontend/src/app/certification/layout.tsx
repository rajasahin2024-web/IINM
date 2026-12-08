import type { Metadata } from "next";
import { serverFetch, isDbDown } from "@/lib/serverFetch";
import { buildOrganizationEntity } from "@/lib/schema";
import JsonLd from "@/components/JsonLd";
import { getPageSeo } from "@/lib/seo";

const REVALIDATE = 60; // 1 min revalidation

async function getCertificationSeo() {
  const cmsData = await serverFetch("/certification/data", REVALIDATE);
  const data = cmsData && !isDbDown(cmsData) ? (cmsData as any) : null;
  const seo = await getPageSeo({
    pageKey: "certification",
    fallbackPath: "/certification",
    fallbackTitle: data?.seo_title || "Our Certifications & Accreditations",
    fallbackDescription:
      data?.seo_description ||
      "Inspect IINM's official certifications, ISO 9001:2015 quality standards, MSME Udyam registration, Indian Trusts Act charter, and scanned credential archive.",
    fallbackKeywords: data?.seo_keywords,
    fallbackOgImage: data?.og_image_url,
    revalidate: REVALIDATE,
  });
  return { data, seo };
}

export async function generateMetadata(): Promise<Metadata> {
  const { seo } = await getCertificationSeo();
  return seo.metadata;
}

export default async function CertificationLayout({ children }: { children: React.ReactNode }) {
  const [{ seo: { site, baseUrl, siteName, customSchema }, data }, contact, seoSite] = await Promise.all([
    getCertificationSeo(),
    serverFetch("/contact/settings", REVALIDATE),
    serverFetch("/seo/site", REVALIDATE),
  ]);

  // 1. Institutional Schema — mainEntity built centrally from verified fields.
  const institutionalSchema = {
    "@context": "https://schema.org",
    "@type": "AboutPage",
    "name": data?.seo_title || `Certifications & Accreditations — ${siteName}`,
    "url": `${baseUrl}/certification`,
    "description": data?.seo_description || `Official certifications, accreditation standards, and legal trust documents of ${siteName}.`,
    "mainEntity": {
      ...buildOrganizationEntity({
        baseUrl,
        site: site && !isDbDown(site) ? site : null,
        orgIdentity: seoSite && !isDbDown(seoSite) ? seoSite : null,
        contact: contact && !isDbDown(contact) ? contact : null,
      }),
      "knowsAbout": [
        "ISO 9001:2015 Certification",
        "MSME Udyam Registration",
        "Indian Trusts Act 1882",
        "Vocational Skill Standards",
        "Online Certificate Verification",
        "NITI Aayog NGO Darpan"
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
