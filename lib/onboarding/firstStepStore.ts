import { readFirstAction, type OnboardingFirstAction } from "@/lib/onboarding/firstAction";

// Tab-only UI context. Storage can be unavailable, so every access is guarded.
const KEY = "bm_first_step";

export function saveFirstStep(action: OnboardingFirstAction): void {
  try { window.sessionStorage.setItem(KEY, JSON.stringify(action)); } catch { /* storage denied */ }
}

export function clearFirstStep(): void {
  try { window.sessionStorage.removeItem(KEY); } catch { /* storage denied */ }
}

/** With no owner and project, only reports whether something is stored. */
export function loadFirstStep(ownerId?: string, projectId?: string): OnboardingFirstAction | null {
  try {
    const stored = JSON.parse(window.sessionStorage.getItem(KEY) ?? "null");
    if (!stored) return null;
    return readFirstAction(stored, ownerId ?? stored.ownerId, projectId ?? stored.projectId);
  } catch {
    return null;
  }
}
