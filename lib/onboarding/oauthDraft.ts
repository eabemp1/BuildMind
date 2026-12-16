const KEY = "bm_onboarding_oauth_draft_v1";
const MAX_AGE_MS = 30 * 60 * 1000;
const MAX_CHARS = 24_000;

type DepthAnswers = { avoidance: string; revenueModel: string; targetUsers: string };
export type OnboardingOAuthDraft = {
  founderName: string;
  startupName: string;
  idea: string;
  startupStage: string;
  depthAnswers: DepthAnswers;
  worries: string[];
};

type TabStore = Pick<Storage, "getItem" | "setItem" | "removeItem">;
const nonblank = (value: unknown): value is string => typeof value === "string" && value.trim().length > 0;
const isText = (value: unknown): value is string => typeof value === "string";

function parse(raw: string, userId: string, now: number): OnboardingOAuthDraft | null {
  if (raw.length > MAX_CHARS) return null;
  const row = JSON.parse(raw);
  if (
    row?.userId !== userId || typeof row?.savedAt !== "number" ||
    !Number.isFinite(row.savedAt) || row.savedAt > now || now - row.savedAt > MAX_AGE_MS ||
    !nonblank(row.founderName) || !nonblank(row.startupName) ||
    !nonblank(row.idea) || !nonblank(row.startupStage) ||
    !isText(row.depthAnswers?.avoidance) || !isText(row.depthAnswers?.revenueModel) ||
    !isText(row.depthAnswers?.targetUsers) || !Array.isArray(row.worries) || !row.worries.every(isText)
  ) return null;
  return {
    founderName: row.founderName,
    startupName: row.startupName,
    idea: row.idea,
    startupStage: row.startupStage,
    depthAnswers: {
      avoidance: row.depthAnswers.avoidance,
      revenueModel: row.depthAnswers.revenueModel,
      targetUsers: row.depthAnswers.targetUsers,
    },
    worries: row.worries,
  };
}

export function saveOnboardingOAuthDraft(storage: TabStore, userId: string, draft: OnboardingOAuthDraft): boolean {
  try {
    if (!userId) return false;
    const now = Date.now();
    const raw = JSON.stringify({ ...draft, userId, savedAt: now });
    if (!parse(raw, userId, now)) return false;
    storage.setItem(KEY, raw);
    return true;
  } catch {
    // Block the optional navigation, not the existing inputs, when browser storage is denied.
    return false;
  }
}

export function loadOnboardingOAuthDraft(storage: TabStore, userId: string): OnboardingOAuthDraft | null {
  try {
    const raw = storage.getItem(KEY);
    if (!raw) return null;
    const draft = parse(raw, userId, Date.now());
    if (draft) return draft;
  } catch {
    // Treat corrupt or inaccessible browser state as absent.
  }
  clearOnboardingOAuthDraft(storage);
  return null;
}

export function clearOnboardingOAuthDraft(storage: TabStore) {
  try { storage.removeItem(KEY); } catch { /* browser may block storage */ }
}
