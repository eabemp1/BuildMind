import { redirect } from "next/navigation";
import { safeAuthNextPath } from "@/lib/auth/redirect";

export default async function SignupRedirect({
  searchParams,
}: {
  searchParams: Promise<{ next?: string | string[] }>;
}) {
  const { next } = await searchParams;
  const target = typeof next === "string" ? safeAuthNextPath(next, "") : "";
  const query = new URLSearchParams({ tab: "signup" });
  if (target) query.set("next", target);
  redirect(`/auth/login?${query.toString()}`);
}
