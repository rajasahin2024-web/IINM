import type { Metadata } from "next";

// Auth/utility page — keep out of search indexes (noindex, follow).
export const metadata: Metadata = {
  title: "Forgot Password",
  robots: { index: false, follow: true },
};

export default function Layout({ children }: { children: React.ReactNode }) {
  return children;
}
