/**
 * lib/discovery/markets.ts: decides whose evidence to look for, from what the founder wrote.
 *
 * Deliberately takes no IP address, location or timezone: where the founder sits says nothing about where the buyer is.
 * A Ghana-based founder selling software to overseas merchants needs evidence about those merchants. An Accra salon
 * needs evidence about Accra customers. When both are in play there are two routes, with separate evidence.
 * Every inferred field is returned as an editable assumption. A question is asked only when the missing answer
 * would change what is researched.
 */
import type { Assumption, MarketInput, MarketRoute } from "./types";

const PLACES = ["accra", "kumasi", "tamale", "takoradi", "ghana", "lagos", "abuja", "nigeria", "nairobi", "kenya", "kampala", "uganda", "dakar", "senegal", "johannesburg", "cape town", "south africa", "cairo", "egypt", "london", "uk", "united kingdom", "germany", "france", "spain", "canada", "australia", "india", "mumbai", "united states", "usa", "us", "new york", "texas"];
const INTL_CUE = /\b(overseas|abroad|international|cross[- ]border|foreign|outside (ghana|nigeria|kenya|africa)|us merchants|american|european|eu merchants|uk merchants|shopify merchants|amazon sellers)\b/i;
const LOCAL_CUE = /\b(local|neighbou?rhood|in my (town|city|area)|nearby|street|market (women|traders)|here in)\b/i;
const SOFTWARE = /\b(software|saas|app|api|platform|plugin|dashboard|automation|tool|integration)\b/i;
const SERVICE = /\b(service|salon|barber|restaurant|clinic|school|tutor|repair|laundry|delivery|logistics|consult|agency|cleaning|catering|hawkers?|traders?|shop|store|farm)\b/i;
const PRODUCT = /\b(sell|manufactur|produce|brand|clothing|food product|cosmetics|goods)\b/i;
const FOUNDER_AT = /\b(?:i(?:'m| am)(?: based)? in|based in)\s+([a-z ]{3,24})/i;
const PAYER = /\b(?:paid by|bought by|(?:the )?([a-z ]{3,30}?) (?:will |would )?pay(?:s)?\b)/i;

const norm = (t: string) => ` ${t.toLowerCase().replace(/[^a-z ]/g, " ")} `;
const pretty = (p: string) => (p === "us" || p === "usa" ? "United States" : p === "uk" ? "United Kingdom" : p.replace(/\b\w/g, (c) => c.toUpperCase()));
export const placesIn = (t: string): string[] => PLACES.filter((p) => norm(t).includes(` ${p} `)).map(pretty);
const A = (key: Assumption["key"], value: string, source: Assumption["source"]): Assumption => ({ key, value, source, editable: true });
/** Places that count as the same market as `place` (a country includes its listed cities; a city is only itself). */
const WITHIN: Record<string, string[]> = {
  ghana: ["accra", "kumasi", "tamale", "takoradi"], nigeria: ["lagos", "abuja"], kenya: ["nairobi"], uganda: ["kampala"], senegal: ["dakar"],
  "south africa": ["johannesburg", "cape town"], egypt: ["cairo"], "united kingdom": ["london", "uk"], uk: ["london", "united kingdom"], india: ["mumbai"],
  "united states": ["new york", "texas", "usa", "us"], usa: ["united states", "new york", "texas", "us"], us: ["united states", "usa", "new york", "texas"],
};
export function sameMarketPlaces(place: string): string[] {
  const k = place.toLowerCase();
  return [k, ...(WITHIN[k] ?? [])];
}
const clean = (s?: string) => (s ?? "").trim().slice(0, 400);
const asBiz = (s: string): MarketRoute["businessType"] =>
  /software|saas|app|api|platform/i.test(s) ? "software" : /service|salon|clinic|school|restaurant/i.test(s) ? "service" : /product|goods/i.test(s) ? "physical_product" : "unspecified";

export function inferMarkets(input: MarketInput): MarketRoute[] {
  const idea = clean(input.idea);
  const statedGeo = clean(input.geography);
  const text = [idea, clean(input.buyer), statedGeo, clean(input.workflow)].join(" ");
  const founderPlace = placesIn(idea.match(FOUNDER_AT)?.[1] ?? "")[0] ?? null;
  const workflow = clean(input.workflow) || null;
  const businessType: MarketRoute["businessType"] = input.businessType ? asBiz(input.businessType) : SOFTWARE.test(text) ? "software" : SERVICE.test(text) ? "service" : PRODUCT.test(text) ? "physical_product" : "unspecified";
  const bizSource: Assumption["source"] = input.businessType ? "founder" : "inferred";
  const segmentIn = (t: string): string => clean(input.buyer) || (t.match(/\b(?:for|to|selling to|serving)\s+([a-z0-9' -]{4,60}?)(?:[.,;]| who | that | in | using |$)/i)?.[1]?.trim() ?? "");
  const payerText = (idea.match(PAYER)?.[1] ?? "").trim();

  // One sentence can be about overseas buyers and the next about local ones: judge each part on its own.
  const parts = (idea || text).split(/[.;]| and also | as well as |, also /i).map((p) => p.trim()).filter(Boolean);
  const statedIntl = /\b(international|overseas|abroad)\b/i.test(statedGeo);
  const judged = parts.map((t) => {
    const i = INTL_CUE.test(t) || statedIntl;
    const l = !i && (Boolean(placesIn(statedGeo)[0]) || LOCAL_CUE.test(t) || (SERVICE.test(t) && !SOFTWARE.test(t)));
    return { t, i, l, place: placesIn(statedGeo)[0] ?? placesIn(t).find((p) => p !== founderPlace) ?? null };
  });
  const intlPart = judged.find((j) => j.i);
  const localPart = judged.find((j) => j.l);

  const mk = (kind: "local" | "international", place: string | null, from: string): MarketRoute => {
    const segment = segmentIn(from);
    const payer = payerText || segment;
    const geoLabel = kind === "international" ? (place ?? "overseas, country not stated") : (place ?? founderPlace ?? "location not stated");
    const assumptions: Assumption[] = [
      A("buyer", segment || "not stated", input.buyer ? "founder" : "inferred"),
      A("user", segment || "not stated", input.buyer ? "founder" : "inferred"),
      payerText ? A("payer", payerText, "inferred") : A("payer", segment ? `${segment} (assumed to be the same people who use it)` : "not stated", "inferred"),
      A("geography", `${kind === "international" ? "Buyers outside the founder's country: " : "Buyers where it is delivered: "}${geoLabel}`, statedGeo ? "founder" : "inferred"),
      A("businessType", businessType, bizSource),
      ...(workflow ? [A("workflow", workflow, "founder")] : []),
    ];
    // Asked only when the answer changes the research: an overseas buyer needs a named country or lane.
    const question: MarketRoute["question"] = kind === "international" && !place
      ? { key: "geography", text: "Which country, or which shipping lane, are the buyers in? Evidence from one country does not carry over to another." }
      : !segment ? { key: "buyer", text: "Who would use it, and who would pay for it?" } : null;
    const id = kind === "international" ? place : (place ?? founderPlace);
    return {
      id: `${kind}:${id ? id.toLowerCase().replace(/\s+/g, "-") : "unspecified"}`,
      label: kind === "international" ? `International buyers${place ? `: ${place}` : ""}` : `Local buyers${place ?? founderPlace ? `: ${place ?? founderPlace}` : ""}`,
      geography: { kind, place: kind === "international" ? place : (place ?? founderPlace) },
      segment, user: segment, payer, businessType, workflow, assumptions, question,
    };
  };

  const routes: MarketRoute[] = [];
  if (intlPart) routes.push(mk("international", intlPart.place && intlPart.place !== founderPlace ? intlPart.place : null, intlPart.t));
  if (localPart) routes.push(mk("local", localPart.place ?? founderPlace, localPart.t));
  if (!routes.length) {
    // Nothing says where the buyers are. Ask rather than guess from where the founder is.
    routes.push({ ...mk("local", null, text), geography: { kind: "unspecified", place: null }, id: "unspecified", label: "Buyers: location not stated", question: { key: "geography", text: "Where are the people who would buy this? Evidence from one place does not carry over to another." } });
  }
  return routes;
}
