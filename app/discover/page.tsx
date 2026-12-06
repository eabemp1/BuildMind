import { notFound } from "next/navigation";
import { discoveryEnabled } from "@/lib/discovery/flag";
import DiscoverApp from "@/components/discover/DiscoverApp";

export const dynamic = "force-dynamic";
export const metadata = { title: "Find a problem · BuildMind" };

/** Off unless NEXT_PUBLIC_DISCOVERY_ENABLED=1. Off is a plain 404. */
export default function DiscoverPage() {
  if (!discoveryEnabled()) notFound();
  return <DiscoverApp />;
}
