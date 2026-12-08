import type { Metadata } from "next";
import JsonLd from "@/components/JsonLd";
import { getPageSeo } from "@/lib/seo";
import { serverFetch, isDbDown } from "@/lib/serverFetch";
import { buildOrganizationEntity, type SiteIdentityInput } from "@/lib/schema";

const REVALIDATE = 300;

export async function generateMetadata(): Promise<Metadata> {
  const { metadata } = await getPageSeo({
    pageKey: "about_us",
    fallbackPath: "/about-us",
    fallbackTitle: "About Us",
    fallbackDescription:
      "Learn about our mission, vision, and the team behind our AI-powered learning platform.",
    revalidate: REVALIDATE,
  });
  return metadata;
}

export default async function AboutUsLayout({ children }: { children: React.ReactNode }) {
  const [{ site, baseUrl, siteName, customSchema }, contact, seoSite] = await Promise.all([
    getPageSeo({
      pageKey: "about_us",
      fallbackPath: "/about-us",
      fallbackTitle: "About Us",
      fallbackDescription: "About our AI-powered learning platform.",
      revalidate: REVALIDATE,
    }),
    serverFetch("/contact/settings", REVALIDATE),
    serverFetch("/seo/site", REVALIDATE),
  ]);

  const aboutSchema = {
    "@context": "https://schema.org",
    "@type": "AboutPage",
    "name": `About Us — ${siteName}`,
    "url": `${baseUrl}/about-us`,
    "mainEntity": buildOrganizationEntity({
      baseUrl,
      site: site as SiteIdentityInput | null,
      contact: contact && !isDbDown(contact) ? contact : null,
      orgIdentity: seoSite && !isDbDown(seoSite) ? seoSite : null,
      entityType: "EducationalOrganization",
    }),
  };

  return (
    <>
      <JsonLd data={customSchema ? [aboutSchema, customSchema] : aboutSchema} />
      {children}
    </>
  );
}
