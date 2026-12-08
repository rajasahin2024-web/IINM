"use client";

import React, { useEffect } from "react";

/**
 * Branded route-level error boundary. Renders when a page throws at render
 * time (instead of Next's default unstyled crash screen). Offers a retry
 * and a way home; never indexed (error responses are 5xx).
 */
export default function Error({
  error,
  reset,
}: {
  error: Error & { digest?: string };
  reset: () => void;
}) {
  useEffect(() => {
    console.error("Route error:", error);
  }, [error]);

  return (
    <div style={{ minHeight: "60vh", display: "flex", alignItems: "center", justifyContent: "center", padding: "80px 24px", background: "#f8fafc", fontFamily: "'Inter','Segoe UI',system-ui,sans-serif" }}>
      <div style={{ maxWidth: 560, textAlign: "center" }}>
        <div style={{ width: 64, height: 64, borderRadius: "50%", background: "#fef2f2", color: "#e63946", display: "flex", alignItems: "center", justifyContent: "center", fontSize: 30, margin: "0 auto 20px" }}>
          !
        </div>
        <h1 style={{ fontSize: "clamp(20px,4vw,28px)", fontWeight: 800, color: "#0a1628", marginBottom: 10 }}>
          Something went wrong
        </h1>
        <p style={{ fontSize: 15, color: "#475569", lineHeight: 1.6, marginBottom: 28 }}>
          An unexpected error occurred while loading this page. Please try again —
          if the problem persists, the site may be under maintenance.
        </p>
        <div style={{ display: "flex", gap: 14, justifyContent: "center", flexWrap: "wrap" }}>
          <button
            onClick={reset}
            style={{ background: "#0a1628", color: "#fff", border: "none", borderRadius: 8, padding: "12px 28px", fontSize: 14, fontWeight: 700, cursor: "pointer" }}
          >
            Try again
          </button>
          <a
            href="/"
            style={{ background: "#fff", color: "#0a1628", border: "1px solid #cbd5e1", borderRadius: 8, padding: "12px 28px", fontSize: 14, fontWeight: 700, textDecoration: "none" }}
          >
            Back to Home
          </a>
        </div>
      </div>
    </div>
  );
}
