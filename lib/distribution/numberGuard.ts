// Pure numeric claim guard, safe for client and server surfaces.
/** Numbers that carry a claim (2+ digits, %, $) and are not in the allowed text. */
export function unsupportedNumbers(text: string, allowed: string): string[] {
  const ok = allowed.toLowerCase();
  const found = text.match(/[$€£]?\d[\d,]*(?:\.\d+)?%?/g) ?? [];
  return found.filter((n) => {
    const bare = n.replace(/[$€£,]/g, "");
    if (!/%/.test(n) && !/^[$€£]/.test(n) && bare.replace(/\.\d+/, "").length < 2) return false;
    return !ok.includes(n.toLowerCase()) && !ok.includes(bare);
  });
}
