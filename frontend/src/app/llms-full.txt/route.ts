import { serverFetch } from "@/lib/serverFetch";

export const dynamic = "force-dynamic";

/**
 * /llms-full.txt — full markdown content dump for LLMs.
 *
 * Controlled by the admin toggle SiteSettings.llms_full_enabled
 * (Admin → SEO/AEO → Site SEO / llms.txt). When disabled, this route
 * returns 404 so crawlers stop fetching it.
 */
export async function GET() {
  // The enabled/disabled switch must take effect immediately. The backend
  // still caches the generated content in-process, so no-store here does not
  // re-query the database for every crawler hit.
  const data = await serverFetch("/seo/llms-full", 0);
  const payload = data && !("__dbDown" in data) ? (data as { enabled?: boolean; content?: string | null }) : null;

  if (payload && payload.enabled === false) {
    return new Response("Not found", {
      status: 404,
      headers: { "Content-Type": "text/plain; charset=utf-8" },
    });
  }

  const content = payload?.content ? payload.content : "# IINM\n";
  return new Response(content, {
    headers: {
      "Content-Type": "text/plain; charset=utf-8",
      "Cache-Control": "public, s-maxage=21600, stale-while-revalidate=86400",
    },
  });
}
