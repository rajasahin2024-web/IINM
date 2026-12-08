import React from "react";
import type { Metadata } from "next";
import WebinarLanding from "./WebinarLanding";
import { webinarCopy } from "./copy";
import { serverFetch, isDbDown } from "@/lib/serverFetch";

/**
 * Self-canonical metadata: without an explicit canonical this landing page
 * used to inherit the root layout's homepage canonical. Fetched per-request
 * so the canonical base URL always matches admin settings.
 */
export async function generateMetadata(): Promise<Metadata> {
  const site = await serverFetch("/settings/site", 300);
  const baseUrl = site && !isDbDown(site) && (site as any).canonical_base_url
    ? (site as any).canonical_base_url.replace(/\/$/, "")
    : "https://iinmedu.com";

  return {
    title: { absolute: webinarCopy.meta.title },
    description: webinarCopy.meta.description,
    robots: { index: true, follow: true },
    alternates: { canonical: `${baseUrl}/webinar` },
    openGraph: {
      title: webinarCopy.meta.title,
      description: webinarCopy.meta.description,
      type: "website",
      url: `${baseUrl}/webinar`,
    },
  };
}

export default function WebinarPage() {
  return <WebinarLanding />;
}
