import type { Metadata } from "next";
import JsonLd from "@/components/JsonLd";
import { getPageSeo } from "@/lib/seo";
import { serverFetch, isDbDown } from "@/lib/serverFetch";
import { buildOrganizationEntity, type SiteIdentityInput } from "@/lib/schema";

const REVALIDATE = 300;

export async function generateMetadata(): Promise<Metadata> {
  const { metadata } = await getPageSeo({
    pageKey: "contact_us",
    fallbackPath: "/contact-us",
    fallbackTitle: "Contact Us",
    fallbackDescription:
      "Get in touch with our team for any questions about courses, enrollment, or support.",
    revalidate: REVALIDATE,
  });
  return metadata;
}

export default async function ContactUsLayout({ children }: { children: React.ReactNode }) {
  const [{ site, baseUrl, siteName, customSchema }, contact, seoSite] = await Promise.all([
    getPageSeo({
      pageKey: "contact_us",
      fallbackPath: "/contact-us",
      fallbackTitle: "Contact Us",
      fallbackDescription: "Contact our team.",
      revalidate: REVALIDATE,
    }),
    serverFetch("/contact/settings", REVALIDATE),
    serverFetch("/seo/site", REVALIDATE),
  ]);

  const contactSchema = {
    "@context": "https://schema.org",
    "@type": "ContactPage",
    "name": `Contact Us — ${siteName}`,
    "url": `${baseUrl}/contact-us`,
    "mainEntity": buildOrganizationEntity({
      baseUrl,
      site: site as SiteIdentityInput | null,
      contact: contact && !isDbDown(contact) ? contact : null,
      orgIdentity: seoSite && !isDbDown(seoSite) ? seoSite : null,
      entityType: "Organization",
    }),
  };

  return (
    <>
      <JsonLd data={customSchema ? [contactSchema, customSchema] : contactSchema} />
      {children}
    </>
  );
}
