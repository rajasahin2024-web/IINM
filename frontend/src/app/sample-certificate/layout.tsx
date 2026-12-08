import type { Metadata } from "next";
import { serverFetch, isDbDown } from "@/lib/serverFetch";
import { buildOrganizationSchema } from "@/lib/schema";
import JsonLd from "@/components/JsonLd";
import { getPageSeo } from "@/lib/seo";

const REVALIDATE = 60; // 1 min revalidation

async function getSampleCertificateSeo() {
  const cmsData = await serverFetch("/sample-certificate/data", REVALIDATE);
  const data = cmsData && !isDbDown(cmsData) ? (cmsData as any) : null;
  const seo = await getPageSeo({
    pageKey: "sample_certificate",
    fallbackPath: "/sample-certificate",
    fallbackTitle: data?.seo_title || "Sample Certificates & Verified Credentials",
    fallbackDescription:
      data?.seo_description ||
      "Inspect official sample certificates awarded by IINM for AI, Full Stack Cloud Engineering, Data Science, and Cyber Security. 100% verified online with tamper-proof QR codes.",
    fallbackKeywords: data?.seo_keywords,
    fallbackOgImage: data?.og_image_url,
    revalidate: REVALIDATE,
  });
  return { data, seo };
}

export async function generateMetadata(): Promise<Metadata> {
  const { seo } = await getSampleCertificateSeo();
  return seo.metadata;
}

export default async function SampleCertificateLayout({ children }: { children: React.ReactNode }) {
  const [{ seo: { site, baseUrl, customSchema }, data }, contact, seoSite] = await Promise.all([
    getSampleCertificateSeo(),
    serverFetch("/contact/settings", REVALIDATE),
    serverFetch("/seo/site", REVALIDATE),
  ]);

  // Educational Organization Schema — built centrally from verified fields
  // (sameAs comes from admin-controlled social URLs, never hardcoded).
  const orgSchema: Record<string, unknown> = {
    ...buildOrganizationSchema({
      baseUrl,
      site: site && !isDbDown(site) ? site : null,
      orgIdentity: seoSite && !isDbDown(seoSite) ? seoSite : null,
      contact: contact && !isDbDown(contact) ? contact : null,
    }),
    knowsAbout: [
      "Artificial Intelligence Specialization",
      "Full Stack Cloud Engineering",
      "Data Science and MLOps",
      "Cyber Security and Network Defense",
      "Online Certificate Verification",
    ],
  };

  // AEO FAQPage Schema
  let faqSchema: Record<string, any> | null = null;
  if (data?.aeo_faqs_json) {
    try {
      const parsedFaqs = JSON.parse(data.aeo_faqs_json);
      if (Array.isArray(parsedFaqs) && parsedFaqs.length > 0) {
        faqSchema = {
          "@context": "https://schema.org",
          "@type": "FAQPage",
          mainEntity: parsedFaqs.map((faq: { q: string; a: string }) => ({
            "@type": "Question",
            name: faq.q,
            acceptedAnswer: {
              "@type": "Answer",
              text: faq.a,
            },
          })),
        };
      }
    } catch {
      // ignore
    }
  }

  return (
    <>
      <JsonLd data={customSchema ? [orgSchema, customSchema] : orgSchema} />
      {faqSchema && <JsonLd data={faqSchema} />}
      {children}
    </>
  );
}
