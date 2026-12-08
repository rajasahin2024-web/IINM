import type { Metadata } from "next";

// Private transactional page (per-invoice/receipt) — never index.
export const metadata: Metadata = {
  robots: { index: false, follow: false },
};

export default function Layout({ children }: { children: React.ReactNode }) {
  return children;
}
