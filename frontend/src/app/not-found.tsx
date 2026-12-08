import Link from "next/link";
import PublicNavbar from "@/components/PublicNavbar";
import PublicFooter from "@/components/PublicFooter";

/**
 * Branded sitewide 404. Rendered whenever `notFound()` is raised (unknown
 * blog/course slugs, bad URLs) — real HTTP 404 status, crawlable content,
 * and links back into the site so crawlers re-discover live pages.
 */
export default function NotFound() {
  return (
    <div style={{ minHeight: "100vh", display: "flex", flexDirection: "column", background: "#f8fafc", fontFamily: "'Inter','Segoe UI',system-ui,sans-serif" }}>
      <PublicNavbar />
      <main style={{ flex: 1, display: "flex", alignItems: "center", justifyContent: "center", padding: "80px 24px" }}>
        <div style={{ maxWidth: 640, textAlign: "center" }}>
          <div style={{ fontSize: "clamp(72px,14vw,120px)", fontWeight: 900, lineHeight: 1, letterSpacing: "-4px", background: "linear-gradient(135deg, #e63946 0%, #a21824 100%)", WebkitBackgroundClip: "text", WebkitTextFillColor: "transparent", marginBottom: 12 }}>
            404
          </div>
          <h1 style={{ fontSize: "clamp(22px,4vw,32px)", fontWeight: 800, color: "#0a1628", marginBottom: 12, letterSpacing: -0.5 }}>
            This page could not be found
          </h1>
          <p style={{ fontSize: 16, color: "#475569", lineHeight: 1.6, marginBottom: 32 }}>
            The page you are looking for may have been moved, renamed, or never existed.
            Check the URL, or continue exploring from one of the links below.
          </p>
          <div style={{ display: "flex", gap: 14, justifyContent: "center", flexWrap: "wrap" }}>
            <Link href="/" style={{ background: "#0a1628", color: "#fff", border: "none", borderRadius: 8, padding: "12px 28px", fontSize: 14, fontWeight: 700, textDecoration: "none" }}>
              Back to Home
            </Link>
            <Link href="/courses" style={{ background: "#fff", color: "#0a1628", border: "1px solid #cbd5e1", borderRadius: 8, padding: "12px 28px", fontSize: 14, fontWeight: 700, textDecoration: "none" }}>
              Browse Courses
            </Link>
            <Link href="/blog" style={{ background: "#fff", color: "#0a1628", border: "1px solid #cbd5e1", borderRadius: 8, padding: "12px 28px", fontSize: 14, fontWeight: 700, textDecoration: "none" }}>
              Read the Blog
            </Link>
          </div>
        </div>
      </main>
      <PublicFooter />
    </div>
  );
}
