import { NextResponse } from "next/server";
import type { NextRequest } from "next/server";

// Server-side middleware talks to the backend over a fast, cert-free
// internal HTTP URL (avoids self-signed-cert TLS errors). Falls back to the
// public NEXT_PUBLIC_API_URL if the internal var is absent.
const API_BASE = process.env.API_URL || process.env.NEXT_PUBLIC_API_URL || "";

// In-memory cache for maintenance check (avoids hitting API on every single request)
let cachedMaintenance: {
  status: "ok" | "down" | "maintenance";
  data: any;
  site: { site_name?: string; logo_url?: string; dark_logo_url?: string } | null;
  timestamp: number;
} | null = null;
const CACHE_TTL_MS = 10_000; // 10 seconds

// In-memory cache for SEO redirects (avoids hitting API on every single request)
let cachedRedirects: { rules: { from_path: string; to_path: string; status_code: number }[]; timestamp: number } | null = null;
const REDIRECT_CACHE_TTL_MS = 60_000; // 60 seconds

// Retry-After hint (seconds) served with 503 outage responses so crawlers
// come back instead of dropping the URLs.
const RETRY_AFTER_SECONDS = "3600";

function escapeHtml(value: unknown): string {
  return String(value ?? "")
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;")
    .replace(/'/g, "&#39;");
}

/**
 * SEO-safe outage response: serve the branded maintenance page content
 * directly with HTTP 503 + Retry-After. A 307 redirect to /maintenance
 * would tell crawlers the old URLs "moved"; 503 says "temporarily
 * unavailable — come back later", which preserves rankings.
 */
function maintenanceResponse(
  request: NextRequest,
  maintenance: { maintenance_title?: string; maintenance_message?: string; maintenance_bg_image_url?: string } | null,
  site: { site_name?: string; logo_url?: string; dark_logo_url?: string } | null
): NextResponse {
  const siteName = site?.site_name || "IINM";
  const title = maintenance?.maintenance_title || `${siteName} is under maintenance`;
  const message =
    maintenance?.maintenance_message ||
    "We are performing scheduled maintenance to improve your experience. The site will be back shortly — please check back soon.";
  const bg = maintenance?.maintenance_bg_image_url || "";
  const logo = site?.dark_logo_url || site?.logo_url || "";

  const html = `<!DOCTYPE html>
<html lang="en">
<head>
<meta charset="utf-8"/>
<meta name="viewport" content="width=device-width, initial-scale=1"/>
<meta name="robots" content="noindex, follow"/>
<title>${escapeHtml(title)}</title>
<style>
  * { box-sizing: border-box; }
  body { margin: 0; min-height: 100vh; display: flex; align-items: center; justify-content: center;
    font-family: 'Inter','Segoe UI',system-ui,-apple-system,sans-serif; color: #fff; text-align: center;
    background: #0a1628; ${bg ? `background-image: linear-gradient(rgba(10,22,40,0.82), rgba(10,22,40,0.9)), url('${escapeHtml(bg)}'); background-size: cover; background-position: center;` : ""} }
  .wrap { max-width: 640px; padding: 48px 24px; }
  .logo { max-height: 56px; max-width: 180px; margin-bottom: 28px; object-fit: contain; }
  h1 { font-size: clamp(24px, 5vw, 40px); font-weight: 800; letter-spacing: -0.5px; margin: 0 0 16px; }
  p { font-size: 16px; line-height: 1.7; color: rgba(255,255,255,0.78); margin: 0 0 28px; }
  .pulse { display: inline-flex; gap: 6px; margin-bottom: 24px; }
  .pulse span { width: 8px; height: 8px; border-radius: 50%; background: #e63946; animation: pulse 1.4s ease-in-out infinite; }
  .pulse span:nth-child(2) { animation-delay: 0.2s; background: #f8fafc; }
  .pulse span:nth-child(3) { animation-delay: 0.4s; background: #e63946; }
  @keyframes pulse { 0%, 100% { opacity: 0.35; transform: scale(0.85); } 50% { opacity: 1; transform: scale(1.15); } }
  a.home { display: inline-block; background: rgba(255,255,255,0.1); border: 1px solid rgba(255,255,255,0.25);
    color: #fff; text-decoration: none; border-radius: 8px; padding: 12px 28px; font-size: 14px; font-weight: 700; }
</style>
</head>
<body>
  <div class="wrap">
    ${logo ? `<img class="logo" src="${escapeHtml(logo)}" alt="${escapeHtml(siteName)}"/>` : ""}
    <div class="pulse" aria-hidden="true"><span></span><span></span><span></span></div>
    <h1>${escapeHtml(title)}</h1>
    <p>${escapeHtml(message)}</p>
    <a class="home" href="/">Retry homepage</a>
  </div>
</body>
</html>`;

  return new NextResponse(html, {
    status: 503,
    headers: {
      "Content-Type": "text/html; charset=utf-8",
      "Retry-After": RETRY_AFTER_SECONDS,
      "Cache-Control": "no-store, max-age=0",
    },
  });
}

async function fetchSiteBranding(): Promise<{ site_name?: string; logo_url?: string; dark_logo_url?: string } | null> {
  try {
    const controller = new AbortController();
    const timeoutId = setTimeout(() => controller.abort(), 2000);
    const res = await fetch(`${API_BASE}/settings/site`, { cache: "no-store", signal: controller.signal });
    clearTimeout(timeoutId);
    if (res.ok) return await res.json();
    return null;
  } catch {
    return null;
  }
}

export async function middleware(request: NextRequest) {
  const { pathname } = request.nextUrl;

  // ── www → apex canonical host 301 (IIN-183 Task 4) ──
  // This must run before every other route skip: canonical host enforcement
  // applies to public pages, admin/API paths, and static assets alike.
  // Exact allowlist match (no derived-host redirects) so a spoofed Host header
  // can never turn this into an open redirect. Dev/IP hosts never match.
  const CANONICAL_WWW_HOST = "www.iinmedu.com";
  const CANONICAL_APEX_HOST = "iinmedu.com";
  const hostHeader = (request.headers.get("host") || "").toLowerCase().split(":", 1)[0];
  const requestHost = hostHeader || (request.nextUrl.hostname || "").toLowerCase();
  if (requestHost === CANONICAL_WWW_HOST) {
    return NextResponse.redirect(
      new URL(`https://${CANONICAL_APEX_HOST}${pathname}${request.nextUrl.search}`),
      301
    );
  }

  // Skip admin, maintenance, API, and static asset routes for application-level
  // redirect/maintenance handling (after canonical host enforcement above).
  if (
    pathname.startsWith("/admin") ||
    pathname === "/maintenance" ||
    pathname.startsWith("/_next") ||
    pathname.startsWith("/api")
  ) {
    return NextResponse.next();
  }

  // ── SEO Redirect check (runs before maintenance check) ──
  const now = Date.now();
  if (!cachedRedirects || now - cachedRedirects.timestamp > REDIRECT_CACHE_TTL_MS) {
    try {
      const controller = new AbortController();
      const timeoutId = setTimeout(() => controller.abort(), 2000);
      const res = await fetch(`${API_BASE}/seo/redirects`, { cache: "no-store", signal: controller.signal });
      clearTimeout(timeoutId);
      if (res.ok) {
        const rules = await res.json();
        cachedRedirects = { rules: Array.isArray(rules) ? rules : [], timestamp: now };
      }
    } catch {
      // keep old cache or empty
      if (!cachedRedirects) cachedRedirects = { rules: [], timestamp: now };
    }
  }

  if (cachedRedirects && cachedRedirects.rules.length > 0) {
    const match = cachedRedirects.rules.find((r) => r.from_path === pathname);
    if (match) {
      const targetUrl = match.to_path.startsWith("http")
        ? match.to_path
        : new URL(match.to_path, request.url).toString();
      return NextResponse.redirect(targetUrl, match.status_code || 301);
    }
  }

  // Skip if admin is logged in (admin cookie set during login)
  const adminCookie = request.cookies.get("iinm_admin")?.value;
  if (adminCookie === "1") return NextResponse.next();

  // Check in-memory cache first
  if (cachedMaintenance && now - cachedMaintenance.timestamp < CACHE_TTL_MS) {
    if (cachedMaintenance.status !== "ok") {
      return maintenanceResponse(request, cachedMaintenance.data, cachedMaintenance.site);
    }
    return NextResponse.next();
  }

  // Check maintenance mode + DB health
  try {
    const controller = new AbortController();
    const timeoutId = setTimeout(() => controller.abort(), 3000);

    const res = await fetch(`${API_BASE}/settings/maintenance`, {
      cache: "no-store",
      signal: controller.signal,
    });
    clearTimeout(timeoutId);

    if (!res.ok) {
      // DB down or backend error → 503 outage response (SEO-safe)
      const site = await fetchSiteBranding();
      cachedMaintenance = { status: "down", data: null, site, timestamp: now };
      return maintenanceResponse(request, null, site);
    }

    const data = await res.json();
    if (data.maintenance_mode) {
      const site = await fetchSiteBranding();
      cachedMaintenance = { status: "maintenance", data, site, timestamp: now };
      return maintenanceResponse(request, data, site);
    }

    // All good
    cachedMaintenance = { status: "ok", data: null, site: null, timestamp: now };
    return NextResponse.next();
  } catch {
    // Network error or timeout → 503 outage response (SEO-safe)
    const site = await fetchSiteBranding();
    cachedMaintenance = { status: "down", data: null, site, timestamp: now };
    return maintenanceResponse(request, null, site);
  }
}

export const config = {
  // Run on every path so the www→apex canonical redirect above cannot be
  // bypassed on admin/API/asset URLs. Non-public paths still skip the
  // application redirect and maintenance checks inside middleware.
  matcher: ["/:path*"],
};
