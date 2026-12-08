import React from "react";
import type { Metadata } from "next";
import WebinarLanding from "./WebinarLanding";
import { webinarCopy } from "./copy";
import { getPageSeo } from "@/lib/seo";

/**
 * Self-canonical metadata: without an explicit canonical this landing page
 * used to inherit the root layout's homepage canonical. Fetched per-request
 * so the canonical base URL always matches admin settings.
 */
export async function generateMetadata(): Promise<Metadata> {
  const { metadata } = await getPageSeo({
    pageKey: "webinar",
    fallbackPath: "/webinar",
    fallbackTitle: webinarCopy.meta.title,
    fallbackDescription: webinarCopy.meta.description,
    revalidate: 300,
  });
  return metadata;
}

export default function WebinarPage() {
  return <WebinarLanding />;
}
