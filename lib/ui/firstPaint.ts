// Inline bootstrap scripts are executed under the existing per-request CSP nonce.
export const THEME_BOOTSTRAP = "try{var t=localStorage.getItem('bm_theme');if(t==='dark')document.documentElement.classList.remove('light-mode');else document.documentElement.classList.add('light-mode')}catch(e){document.documentElement.classList.add('light-mode')}finally{document.documentElement.classList.add('bm-ready')}";
export const DEFERRED_WEBFONT_BOOTSTRAP = "(function(){var l=document.getElementById('bm-webfonts');if(l){var apply=function(){l.media='all'};if(l.sheet)apply();else l.addEventListener('load',apply,{once:true})}})()";

export type ThemePreference = "light" | "dark";

/** Keep the restricted-storage fallback consistent with the no-script light palette. */
export function readThemePreference(storage: Pick<Storage, "getItem">): ThemePreference {
  try {
    return storage.getItem("bm_theme") === "dark" ? "dark" : "light";
  } catch {
    return "light";
  }
}
