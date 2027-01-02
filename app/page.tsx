import type { Metadata } from "next";
import LandingPageClient from "@/components/landing/LandingPageClient";

export const dynamic = "force-dynamic";

// SEO FIX: the homepage previously had no canonical tag, so buildmind.live/
// and www.buildmind.live/ were served as unresolved duplicates in Search
// Console. This, plus the www redirect in next.config.mjs, fixes that.
export const metadata: Metadata = {
  alternates: { canonical: "https://buildmind.live" },
};

export default function LandingPage() {
  // Product proof is static and honest; no account enumeration is needed
  // on a public first visit. The stats API and owner dashboard remain intact.
  return <LandingPageClient />;
}
