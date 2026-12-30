// All rendered pages and client components in BuildMind use the App Router.
// The only Pages Router route is a native Node API endpoint (no React UI).
// Next automatically installs its mixed-router compatibility overloads when
// pages/api exists; restore App Router's non-null navigation-hook contracts.
// If a rendered Pages Router page is introduced, remove this declaration and
// qualify its nullable hooks separately.
import type { ReadonlyURLSearchParams } from "next/navigation";
declare module "next/navigation" {
  export function useSearchParams(): ReadonlyURLSearchParams;
  export function usePathname(): string;
  export function useParams<T extends Record<string, string | string[]> = Record<string, string | string[]>>(): T;
  export function useSelectedLayoutSegments(): string[];
}
