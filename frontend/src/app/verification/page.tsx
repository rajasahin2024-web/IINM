import { Suspense } from "react";
import type { Metadata } from "next";
import { serverFetch, isDbDown } from "@/lib/serverFetch";
import { brandTitle, brandFromSiteName } from "@/lib/seo";
import AdmissionVerificationClient from "./AdmissionVerificationClient";

const REVALIDATE = 300;

export async function generateMetadata(): Promise<Metadata> {
  const [site, pageMeta] = await Promise.all([
    serverFetch("/settings/site", REVALIDATE),
    serverFetch("/seo/pages/verification", REVALIDATE),
  ]);

  const baseUrl = site && !isDbDown(site) && (site as any).canonical_base_url
    ? (site as any).canonical_base_url.replace(/\/$/, "")
    : "https://iinmedu.com";
  const siteName = site && !isDbDown(site) && (site as any).site_name || "IINM";
  const brand = brandFromSiteName(siteName);

  const rawTitle = pageMeta && !isDbDown(pageMeta) && (pageMeta as any).seo_title
    ? (pageMeta as any).seo_title
    : "Online Admission Verification";
  const description = pageMeta && !isDbDown(pageMeta) && (pageMeta as any).seo_description
    ? (pageMeta as any).seo_description
    : "Verify student admission status, course enrollments, batch allocations, and academic credentials online. Official student verification portal of Indian Institute of New Media.";

  return {
    title: brandTitle(rawTitle, brand),
    description,
    alternates: { canonical: `${baseUrl}/verification` },
    openGraph: {
      title: brandTitle(rawTitle, brand).absolute,
      description,
      type: "website",
      url: `${baseUrl}/verification`,
    },
  };
}

/**
 * /verification — the client reads ?reg=/?q=/?id=/?query= from server props
 * (the page renders dynamically), so the verification portal content —
 * including the H1 and lookup form — is in the initial HTML instead of the
 * "Loading Admission Verification Portal…" fallback crawlers used to see.
 */
export default async function VerificationPage({
  searchParams,
}: {
  searchParams: Promise<{ [key: string]: string | string[] | undefined }>;
}) {
  const params = await searchParams;
  const initialQuery =
    (typeof params.reg === "string" && params.reg) ||
    (typeof params.q === "string" && params.q) ||
    (typeof params.id === "string" && params.id) ||
    (typeof params.query === "string" && params.query) ||
    "";

  return (
    <Suspense
      fallback={
        <div
          style={{
            minHeight: "100vh",
            background: "#f8fafc",
            display: "flex",
            alignItems: "center",
            justifyContent: "center",
            flexDirection: "column",
            gap: "16px",
            color: "#64748b",
            fontSize: "15px",
            fontWeight: 500,
          }}
        >
          <div
            style={{
              width: "42px",
              height: "42px",
              border: "3px solid #e2e8f0",
              borderTopColor: "#4338ca",
              borderRadius: "50%",
              animation: "spin 0.8s linear infinite",
            }}
          />
          <span>Loading Admission Verification Portal…</span>
          <style>{`@keyframes spin { to { transform: rotate(360deg); } }`}</style>
        </div>
      }
    >
      <AdmissionVerificationClient initialQuery={initialQuery} />
    </Suspense>
  );
}
