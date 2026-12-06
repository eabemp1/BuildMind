/**
 * lib/leads/referral.ts: what to say to a directory, association or list. Pure.
 * A referral source is asked for an introduction. It is never pitched the product, offered a pilot, or told it is a customer.
 */
export function referralAsk(a: { sourceName: string; customers: string; place?: string; founderLine?: string }): string {
  const who = a.customers.replace(/\s+/g, " ").trim().slice(0, 120);
  const where = a.place?.trim() ? ` in ${a.place.trim()}` : "";
  const intro = a.founderLine?.trim() ? `${a.founderLine.trim()} ` : "";
  return `Hello ${a.sourceName.trim().slice(0, 80)}, ${intro}I am learning how ${who}${where} handle this today. Could you point me to one member or organiser I could ask for a short conversation? A name or a link is enough. Thank you.`;
}
