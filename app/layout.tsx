import type { Metadata, Viewport } from "next";
import { headers } from "next/headers";
import "./globals.css";
import Providers from "@/components/providers";
import PwaProvider from "@/components/PwaProvider";
import { THEME_BOOTSTRAP, DEFERRED_WEBFONT_BOOTSTRAP } from "@/lib/ui/firstPaint";

// ─── SEO METADATA ──────────────────────────────────────────────────────────
// Domain: buildmind.live (GitHub Student Developer Pack)
// Strategy: own "founder daily action", "startup accountability app",
//           "solo founder tool", "build in public tracker"
export const metadata: Metadata = {
  metadataBase: new URL("https://buildmind.live"),
  title: {
    default: "BuildMind: AI Daily Action Plan for Solo Founders",
    template: "%s | BuildMind",
  },
  description:
    "Stop guessing what to work on. BuildMind picks the one highest-leverage task for your startup each day, learns from what you actually do, and gives you a free startup idea stress test. Free to start.",
  keywords: [
    "founder execution intelligence",
    "what to do next as a founder",
    "founder decision fatigue",
    "daily action for founders",
    "startup execution tool",
    "solo founder productivity",
    "ai for founders",
    "founder momentum tracker",
    "build in public tracker",
    "indie hacker daily planner",
    "validate startup idea free",
    "startup accountability app",
    "founder daily routine",
    "solofounder app",
    "startup stage tracker",
    "buildmind",
    "build mind app",
    "founder next move",
    "remove decision fatigue startup",
  ],
  authors: [{ name: "BuildMind", url: "https://buildmind.live" }],
  creator: "BuildMind",
  publisher: "BuildMind",
  robots: {
    index: true,
    follow: true,
    googleBot: {
      index: true,
      follow: true,
      "max-image-preview": "large",
      "max-snippet": -1,
      "max-video-preview": -1,
    },
  },
  icons: {
    icon: "/favicon.svg",
    shortcut: "/favicon.svg",
    apple: "/logo/apple-touch-icon.png",
  },
  manifest: "/manifest.json",
  appleWebApp: {
    capable: true,
    statusBarStyle: "black-translucent",
    title: "BuildMind",
  },
  openGraph: {
    type: "website",
    locale: "en_US",
    url: "https://buildmind.live",
    siteName: "BuildMind",
    title: "BuildMind — Your next move, already decided",
    description:
      "Founder Execution Intelligence for solo founders. BuildMind watches your startup context and tells you the one highest-leverage thing to do next.",
    images: [
      {
        url: "/logo/buildmind-og-image.png",
        width: 1200,
        height: 630,
        alt: "BuildMind — The next move, already decided",
      },
    ],
  },
  twitter: {
    card: "summary_large_image",
    title: "BuildMind — Founder Execution Intelligence",
    description:
      "BuildMind builds a behavioral memory of how you execute — tracking drift and momentum to decide your next move.",
    images: [{ url: "/logo/buildmind-og-image.png", width: 1200, height: 630 }],
    creator: "@buildmind_os",
  },
  // canonical is set per-page via metadata.alternates in each page file
  verification: {
    // Add your Google Search Console verification token here
    // google: "YOUR_GOOGLE_VERIFICATION_TOKEN",
  },
};

export const viewport: Viewport = {
  themeColor: "#0C0D0F",
};

// ─── STRUCTURED DATA (JSON-LD) ─────────────────────────────────────────────
// Multiple schema types = more Google features (rich results, sitelinks, etc.)
const jsonLd = [
  {
    "@context": "https://schema.org",
    "@type": "SoftwareApplication",
    name: "BuildMind",
    applicationCategory: "BusinessApplication",
    operatingSystem: "Web",
    url: "https://buildmind.live",
    description:
      "BuildMind is a Founder Execution Intelligence system that builds a behavioral memory of how founders work — tracking drift, momentum, and avoidance patterns to surface the highest-leverage next action.",
    featureList: [
      "Founder behavioral memory",
      "Execution drift detection",
      "Agent workforce for market research",
      "Daily execution intelligence",
      "AI Coach with real project data",
      "Break My Startup — brutal AI stress test",
      "Weekly share card for build-in-public",
    ],
    offers: [
      {
        "@type": "Offer",
        name: "Starter",
        price: "0",
        priceCurrency: "USD",
        description: "7 actions/week, 3 AI Coach messages/week",
      },
      {
        "@type": "Offer",
        name: "Builder",
        price: "39",
        priceCurrency: "USD",
        description: "Daily actions, AI Coach, weekly reports, and full Break My Startup analysis",
      },
    ],
    applicationSubCategory: "ProductivityApplication",
    screenshot: "https://buildmind.live/logo/buildmind-og-image.png",
    creator: {
      "@type": "Organization",
      name: "BuildMind",
      url: "https://buildmind.live",
      sameAs: ["https://x.com/buildmind_os"],
    },
  },
  {
    "@context": "https://schema.org",
    "@type": "WebSite",
    url: "https://buildmind.live",
    name: "BuildMind",
    description: "Founder Execution Intelligence for solo founders — daily action engine and behavioral memory",
  },
  {
    "@context": "https://schema.org",
    "@type": "FAQPage",
    mainEntity: [
      {
        "@type": "Question",
        name: "What is BuildMind?",
        acceptedAnswer: {
          "@type": "Answer",
          text: "BuildMind is a Founder Execution Intelligence system — it builds a behavioral memory of how a founder actually executes, decides the next move, stress-tests weak ideas, and keeps founder momentum honest.",
        },
      },
      {
        "@type": "Question",
        name: "How is BuildMind different from a to-do app?",
        acceptedAnswer: {
          "@type": "Answer",
          text: "BuildMind doesn't ask you to plan. It tells you what to do. The action is already decided — by AI, based on your startup stage, your project data, and yesterday's reflection. You don't manage a list. You show up and execute.",
        },
      },
      {
        "@type": "Question",
        name: "Is BuildMind free?",
        acceptedAnswer: {
          "@type": "Answer",
          text: "Yes. BuildMind has a free tier with 3 AI Coach messages a day. Builder plan ($39/month) unlocks daily actions at a much higher limit, the AI Coach, weekly reports, and full Break My Startup analysis.",
        },
      },
      {
        "@type": "Question",
        name: "Who is BuildMind for?",
        acceptedAnswer: {
          "@type": "Answer",
          text: "Solo founders, indie hackers, and first-time entrepreneurs who have an idea or early startup and want to stop planning and start executing. BuildMind works best for people in the idea, validation, prototype, MVP, or launch stage.",
        },
      },
    ],
  },
  {
    "@context": "https://schema.org",
    "@type": "DefinedTermSet",
    name: "BuildMind Founder Execution Framework",
    url: "https://buildmind.live/founder-execution-intelligence",
    hasDefinedTerm: [
      {
        "@type": "DefinedTerm",
        name: "Founder Execution Intelligence",
        url: "https://buildmind.live/founder-execution-intelligence",
      },
      {
        "@type": "DefinedTerm",
        name: "Founder Drift",
        url: "https://buildmind.live/founder-drift",
      },
      {
        "@type": "DefinedTerm",
        name: "Execution Memory",
        url: "https://buildmind.live/execution-memory",
      },
      {
        "@type": "DefinedTerm",
        name: "Startup Cognitive Load",
        url: "https://buildmind.live/startup-cognitive-load",
      },
    ],
  },
];

export default async function RootLayout({ children }: { children: React.ReactNode }) {
  // Read the per-request nonce injected by middleware (W5 CSP fix)
  const headersList = await headers();
  const nonce = headersList.get("x-nonce") ?? "";
  return (
    // Some browser extensions (e.g. Grammarly) inject attributes into <body>
    // before React hydrates, which can trigger a hydration mismatch warning.
    <html lang="en" className="light-mode" suppressHydrationWarning>
      <head>
        <script
          nonce={nonce}
          dangerouslySetInnerHTML={{
            __html: THEME_BOOTSTRAP,
          }}
        />
        {/* The app's own CSS is critical. Optional remote typography must not hold
            the complete document (or the theme bootstrap) on a slow connection.
            Non-matching media downloads without blocking first paint; a nonce-backed
            script activates the existing sheet when available. If it never arrives,
            readable local fallback fonts remain. */}
        <link rel="preconnect" href="https://fonts.googleapis.com" />
        <link rel="preconnect" href="https://fonts.gstatic.com" crossOrigin="anonymous" />
        <link
          id="bm-webfonts"
          rel="stylesheet"
          media="print"
          href="https://fonts.googleapis.com/css2?family=Syne:wght@500;600;700;800&family=DM+Mono:wght@400;500&family=DM+Serif+Display:ital@0;1&family=Inter:wght@400;500;600;700;800&display=swap"
        />
        <script
          nonce={nonce}
          dangerouslySetInnerHTML={{
            __html: DEFERRED_WEBFONT_BOOTSTRAP,
          }}
        />
        {jsonLd.map((schema, i) => (
          <script
            key={i}
            nonce={nonce}
            type="application/ld+json"
            dangerouslySetInnerHTML={{ __html: JSON.stringify(schema) }}
          />
        ))}
        {/* Per-page canonical tags are set via metadata.alternates.canonical in each page */}
        {/* Icons */}
        <link rel="icon" type="image/svg+xml" href="/favicon.svg?v=3" />
        <link rel="shortcut icon" href="/favicon.svg?v=3" />
        <link rel="apple-touch-icon" href="/logo/apple-touch-icon.png" />
        <link rel="sitemap" type="application/xml" href="/sitemap.xml" />
        {/* Theme */}
        <meta name="theme-color" media="(prefers-color-scheme: light)" content="#f2f3f9" />
        <meta name="theme-color" media="(prefers-color-scheme: dark)" content="#0C0D0F" />
        <meta name="color-scheme" content="light dark" />
        {/* Mobile */}
        <meta name="viewport" content="width=device-width, initial-scale=1, maximum-scale=5" />
        <meta name="mobile-web-app-capable" content="yes" />
        <meta name="apple-mobile-web-app-capable" content="yes" />
        <meta name="apple-mobile-web-app-status-bar-style" content="default" />
        <meta name="apple-mobile-web-app-title" content="BuildMind" />
        {/* Geo targeting (helps local/regional discovery) */}
        <meta name="geo.region" content="GH" />
      </head>
      <body suppressHydrationWarning>
        <Providers nonce={nonce}>
          <PwaProvider>{children}</PwaProvider>
        </Providers>
      </body>
    </html>
  );
}
