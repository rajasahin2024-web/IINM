import { Suspense } from "react";
import type { Metadata } from "next";
import { serverFetch, isDbDown } from "@/lib/serverFetch";
import { brandTitle, brandFromSiteName } from "@/lib/seo";
import AdmissionClientView from "./AdmissionClientView";

const REVALIDATE = 300;

export async function generateMetadata(): Promise<Metadata> {
  const [site, pageMeta] = await Promise.all([
    serverFetch("/settings/site", REVALIDATE),
    serverFetch("/seo/pages/admission", REVALIDATE),
  ]);

  const baseUrl = site && !isDbDown(site) && (site as any).canonical_base_url
    ? (site as any).canonical_base_url.replace(/\/$/, "")
    : "https://iinmedu.com";
  const siteName = site && !isDbDown(site) && (site as any).site_name || "IINM";
  const brand = brandFromSiteName(siteName);

  const rawTitle = pageMeta && !isDbDown(pageMeta) && (pageMeta as any).seo_title
    ? (pageMeta as any).seo_title
    : "Online Admission & Slot Booking";
  const description = pageMeta && !isDbDown(pageMeta) && (pageMeta as any).seo_description
    ? (pageMeta as any).seo_description
    : "Apply online and reserve your admission slot for AI, Automation, Digital Media, and Future Tech certification courses at IINM. Secure your batch seat with instant verification and official receipt.";

  return {
    title: brandTitle(rawTitle, brand),
    description,
    alternates: { canonical: `${baseUrl}/admission` },
    openGraph: {
      title: brandTitle(rawTitle, brand).absolute,
      description,
      type: "website",
      url: `${baseUrl}/admission`,
    },
  };
}

/**
 * /admission — the portal client reads ?course=/?course_id= from server
 * props (the page renders dynamically), so the portal content — including
 * the H1 and step UI shell — is in the initial HTML instead of the
 * "Loading Admission Portal…" Suspense fallback crawlers used to see.
 */
export default async function AdmissionPage({
  searchParams,
}: {
  searchParams: Promise<{ [key: string]: string | string[] | undefined }>;
}) {
  const params = await searchParams;
  const courseParam = typeof params.course === "string" ? params.course : "";
  const courseIdParam = typeof params.course_id === "string" ? params.course_id : "";

  return (
    <Suspense
      fallback={
        <div style={{ minHeight: "100vh", display: "flex", alignItems: "center", justifyContent: "center", background: "#f8fafc" }}>
          <div style={{ textAlign: "center" }}>
            <div
              style={{
                width: 44,
                height: 44,
                border: "3px solid #e2e8f0",
                borderTopColor: "#4338ca",
                borderRadius: "50%",
                animation: "spin 0.8s linear infinite",
                margin: "0 auto 16px",
              }}
            />
            <p style={{ color: "#64748b", fontSize: "14px", fontWeight: 500 }}>
              Loading Admission Portal…
            </p>
            <style>{`@keyframes spin { to { transform: rotate(360deg); } }`}</style>
          </div>
        </div>
      }
    >
      <AdmissionClientView initialCourseParam={courseParam} initialCourseIdParam={courseIdParam} />
    </Suspense>
  );
}
