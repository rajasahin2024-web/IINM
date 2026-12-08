import type { Metadata } from "next";
import { notFound } from "next/navigation";
import PublicNavbar from "@/components/PublicNavbar";
import PublicFooter from "@/components/PublicFooter";
import JsonLd from "@/components/JsonLd";
import JobDetailClient from "./JobDetailClient";
import { serverFetch, isDbDown } from "@/lib/serverFetch";
import { absoluteUrl, buildBreadcrumbSchema, employmentType } from "@/lib/schema";
import { brandFromSiteName } from "@/lib/seo";

const REVALIDATE = 120; // 2 minutes

interface PageProps {
  params: Promise<{ slug: string }>;
}

export async function generateMetadata({ params }: PageProps): Promise<Metadata> {
  const { slug } = await params;
  const [jobData, site] = await Promise.all([
    serverFetch(`/career/jobs/${slug}`, REVALIDATE),
    serverFetch("/settings/site", REVALIDATE),
  ]);

  if (!jobData || isDbDown(jobData)) {
    return {
      title: "Career Opportunity | IINM",
      description: "Explore career opportunities and job openings at IINM.",
    };
  }

  const siteName = (site && !isDbDown(site) && (site as any).site_name) || "IINM";
  const baseUrl = (site && !isDbDown(site) && (site as any).canonical_base_url)
    ? (site as any).canonical_base_url.replace(/\/$/, "")
    : "https://iinmedu.com";

  const brand = brandFromSiteName(siteName);
  const title = `${jobData.title} | Careers at ${brand}`;
  const description =
    jobData.summary ||
    (jobData.description ? jobData.description.slice(0, 160) : `Apply for ${jobData.title} at ${siteName}.`);
  const ogImage = jobData.featured_image_url || `${baseUrl}/og-career.jpg`;
  const pageUrl = `${baseUrl}/career/${slug}`;

  return {
    // The phrase "Careers at IINM" already contains the brand, so compose it
    // as an absolute title and prevent the root template appending it again.
    title: { absolute: title },
    description,
    alternates: { canonical: pageUrl },
    openGraph: {
      title,
      description,
      url: pageUrl,
      type: "article",
      siteName,
      images: [{ url: ogImage, width: 1200, height: 630, alt: jobData.title }],
    },
    twitter: {
      card: "summary_large_image",
      title,
      description,
      images: [ogImage],
    },
  };
}

export default async function JobDetailPage({ params }: PageProps) {
  const { slug } = await params;
  const [job, site, contact] = await Promise.all([
    serverFetch(`/career/jobs/${slug}`, REVALIDATE),
    serverFetch("/settings/site", REVALIDATE),
    serverFetch("/contact/settings", REVALIDATE),
  ]);

  if (!job || isDbDown(job) || job.detail === "Job post not found") {
    notFound();
  }

  const baseUrl = (site && !isDbDown(site) && (site as any).canonical_base_url)
    ? (site as any).canonical_base_url.replace(/\/$/, "")
    : "https://iinmedu.com";
  const siteName = (site && !isDbDown(site) && (site as any).site_name) || "IINM";
  const contactData = contact && !isDbDown(contact) ? contact : null;
  const orgLogo = absoluteUrl((site as any)?.logo_url, baseUrl);

  // Rich Schema.org JobPosting structured data for Google Jobs & AI Engines (AEO)
  // Only accurate data is emitted — no fabricated dates or locations.
  const jobSchema: any = {
    "@context": "https://schema.org",
    "@type": "JobPosting",
    title: job.title,
    description: job.description || job.summary || job.title,
    identifier: {
      "@type": "PropertyValue",
      name: job.company_name || siteName,
      value: `IINM-JOB-${job.id}`,
    },
    employmentType: employmentType(job.job_type),
    hiringOrganization: {
      "@type": "Organization",
      name: job.company_name || siteName,
      url: baseUrl,
      ...(job.company_logo_url || orgLogo
        ? { logo: job.company_logo_url || orgLogo }
        : {}),
    },
  };

  const datePosted = job.published_at || job.created_at;
  if (datePosted) {
    jobSchema.datePosted = datePosted;
  }
  if (job.application_deadline) {
    jobSchema.validThrough = `${job.application_deadline}T23:59:59Z`;
  }

  // Location: the job's own location first; the verified org address from
  // contact settings as fallback. Remote jobs use TELECOMMUTE.
  const isRemote = (job.job_type || "").trim().toLowerCase() === "remote";
  const country = (contactData?.country || "IN").trim();
  const jobLocation: Record<string, unknown> | null = (() => {
    if (job.location) {
      return {
        "@type": "Place",
        address: {
          "@type": "PostalAddress",
          addressLocality: job.location,
          addressCountry: country,
        },
      };
    }
    if (contactData && (contactData.city || contactData.address_line1)) {
      const street = [contactData.address_line1, contactData.address_line2]
        .filter(Boolean)
        .join(", ");
      const addr: Record<string, unknown> = { "@type": "PostalAddress", addressCountry: country };
      if (street) addr.streetAddress = street;
      if (contactData.city) addr.addressLocality = contactData.city;
      if (contactData.state) addr.addressRegion = contactData.state;
      if (contactData.pin_code) addr.postalCode = contactData.pin_code;
      return { "@type": "Place", address: addr };
    }
    return null;
  })();
  if (jobLocation) {
    jobSchema.jobLocation = jobLocation;
  }
  if (isRemote) {
    jobSchema.jobLocationType = "TELECOMMUTE";
  }
  if (job.featured_image_url) {
    jobSchema.image = job.featured_image_url;
  }

  if (job.salary_min || job.salary_max) {
    jobSchema.baseSalary = {
      "@type": "MonetaryAmount",
      currency: job.salary_currency || "INR",
      value: {
        "@type": "QuantitativeValue",
        minValue: job.salary_min || undefined,
        maxValue: job.salary_max || undefined,
        unitText: "YEAR",
      },
    };
  }

  if (job.experience_min !== null || job.experience_max !== null) {
    jobSchema.experienceRequirements = {
      "@type": "OccupationalExperienceRequirements",
      monthsOfExperience: (job.experience_min ?? 0) * 12,
    };
  }

  // Breadcrumb schema
  const breadcrumbSchema = buildBreadcrumbSchema([
    { name: "Home", url: baseUrl },
    { name: "Careers", url: `${baseUrl}/career` },
    { name: job.title, url: `${baseUrl}/career/${job.slug}` },
  ]);

  return (
    <div className="cr-detail-root">
      <JsonLd data={[jobSchema, breadcrumbSchema]} />
      <PublicNavbar />
      <JobDetailClient job={job} />
      <PublicFooter />
    </div>
  );
}
