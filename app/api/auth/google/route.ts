import { NextResponse, type NextRequest } from "next/server";
import { createServerClient } from "@supabase/ssr";
import { cookies } from "next/headers";
import { authPublicOrigin, googleCallbackOrigin, PRODUCTION_APP_ORIGIN, safeAuthNextPath } from "@/lib/auth/redirect";

export async function GET(request: NextRequest) {
  const cookieStore = await cookies();
  const next = safeAuthNextPath(request.nextUrl.searchParams.get("next"), "/today");
  const origin = authPublicOrigin(request.url);
  const callbackUrl = new URL("/auth/callback", googleCallbackOrigin(origin));
  callbackUrl.searchParams.set("next", next);
  const supabase = createServerClient(
    process.env.NEXT_PUBLIC_SUPABASE_URL!,
    process.env.NEXT_PUBLIC_SUPABASE_ANON_KEY!,
    {
      cookies: {
        getAll() {
          return cookieStore.getAll();
        },
        setAll(cookiesToSet: Array<{ name: string; value: string; options?: Record<string, unknown> }>) {
          cookiesToSet.forEach(({ name, value, options }) => {
            cookieStore.set(name, value, {
              ...options,
              httpOnly: true,
              secure: origin.startsWith("https:"),
              sameSite: "lax",
              path: "/",
              maxAge: 60 * 10,
              ...(origin === PRODUCTION_APP_ORIGIN ? { domain: ".buildmind.live" } : {}),
            });
          });
        },
      },
    },
  );
  const { data, error } = await supabase.auth.signInWithOAuth({
    provider: "google",
    options: {
      redirectTo: callbackUrl.toString(),
      queryParams: { prompt: "select_account" },
    },
  });
  if (error || !data.url) {
    const loginUrl = new URL("/auth/login", origin);
    loginUrl.searchParams.set("error", "oauth_provider_failed");
    loginUrl.searchParams.set("reason", error?.message ?? "Could not start Google sign-in.");
    return NextResponse.redirect(loginUrl);
  }
  return NextResponse.redirect(data.url);
                            }      
