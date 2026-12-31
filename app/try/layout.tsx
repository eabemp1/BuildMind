import type { Metadata } from "next";

export const metadata: Metadata = {
  alternates: { canonical: "https://buildmind.live/try" },
  title: "Try a Sample Founder Action | BuildMind",
  description: "Try a free stage-based example with an editable draft and evidence to look for. No signup or credit card required.",
};

export default function TryLayout({ children }: { children: React.ReactNode }) {
  return <>{children}</>;
}
