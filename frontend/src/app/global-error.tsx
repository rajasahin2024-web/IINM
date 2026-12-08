"use client";

/**
 * Root-level error boundary — catches errors thrown by the root layout
 * itself (when app/error.tsx cannot render because its own layout failed).
 * Renders a complete standalone HTML document with the brand styling.
 */
export default function GlobalError({
  error,
  reset,
}: {
  error: Error & { digest?: string };
  reset: () => void;
}) {
  return (
    <html lang="en">
      <body style={{ margin: 0, fontFamily: "'Inter','Segoe UI',system-ui,sans-serif", background: "#f8fafc" }}>
        <div style={{ minHeight: "100vh", display: "flex", alignItems: "center", justifyContent: "center", padding: 24 }}>
          <div style={{ maxWidth: 560, textAlign: "center" }}>
            <div style={{ fontSize: 56, fontWeight: 900, color: "#e63946", marginBottom: 12 }}>!</div>
            <h1 style={{ fontSize: 24, fontWeight: 800, color: "#0a1628", marginBottom: 10 }}>
              Something went wrong
            </h1>
            <p style={{ fontSize: 15, color: "#475569", lineHeight: 1.6, marginBottom: 24 }}>
              A critical error occurred. Please try again.
            </p>
            <button
              onClick={reset}
              style={{ background: "#0a1628", color: "#fff", border: "none", borderRadius: 8, padding: "12px 28px", fontSize: 14, fontWeight: 700, cursor: "pointer" }}
            >
              Try again
            </button>
          </div>
        </div>
      </body>
    </html>
  );
}
