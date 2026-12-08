import { serverFetch } from "@/lib/serverFetch";

export const revalidate = 60; // 1 minute — career/catalog corrections must become visible promptly

export async function GET() {
  const data = await serverFetch("/seo/llms-txt", 0);
  const content = data && !("__dbDown" in data) && (data as any).content ? (data as any).content : "# IINM\n";
  return new Response(content, {
    headers: {
      "Content-Type": "text/plain; charset=utf-8",
      "Cache-Control": "public, s-maxage=60, stale-while-revalidate=300",
    },
  });
}
