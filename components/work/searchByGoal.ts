import { searchCatalog, type CatalogEntry } from "@/lib/work/registry";

// Search vocabulary only. Never choose a tool on the founder's behalf or
// change the recommendation engine. Always respect the supplied catalogue.
export const toolGoals: Record<string, string[]> = {
  whatsapp_message: ["Send a WhatsApp DM", "Follow up on WhatsApp"],
  email_sequence: ["Write cold emails", "Follow up with leads", "Email outreach"],
  partner_pitch: ["Find a distribution partner", "Reach a community", "Pitch a partnership"],
  survey: ["Collect customer feedback", "Run a customer survey", "Test demand"],
  moat_canvas: ["Differentiate my product", "Find my moat", "Stand out from competitors"],
  objection_sheet: ["Handle sales objections", "Overcome price objections"],
  one_pager: ["Write a startup summary", "Make a one pager"],
  faq: ["Answer common questions", "Frequently asked questions"],
  pricing_page: ["Explain subscription plans", "Show prices", "Write pricing copy"],
  onboarding_email: ["Welcome new users", "Improve onboarding", "Activate customers"],
  announcement: ["Announce a new feature", "Share product news", "Launch my product"],
  pitch_outline: ["Create a pitch deck", "Pitch to investors", "Raise money"],
  application: ["Apply for funding", "Find grant application help", "Apply to an accelerator"],
  investor_intro: ["Contact investors", "Raise money", "Introduce my startup to an investor"],
  prd: ["Define product requirements", "Scope an MVP", "Write a PRD"],
  job_post: ["Hire a developer", "Recruit a freelancer", "Write a job description"],
  content_calendar: ["Plan social media posts", "Create a content calendar", "Grow my audience"],
  "existing:outreach": ["Contact my first customer", "Get my first customer", "Send a cold DM", "Reach potential customers"],
  "existing:prospects": ["Find my first customer", "Get first customers", "Find leads", "Find early users", "Find prospects", "Get more customers"],
  "existing:validation_kit": ["Interview customers", "Test my idea", "Validate my idea", "Test demand"],
  "existing:competitor_brief": ["Research competitors", "Find alternatives", "Compare competitors"],
  "existing:pricing_test": ["What should I charge", "Set a price", "Test willingness to pay", "Validate pricing"],
  "existing:landing": ["Build a landing page", "Collect signups", "Start a waitlist"],
  "existing:post": ["Write a social media post", "Share on LinkedIn"],
  "existing:launch_plan": ["Launch my product", "Plan a launch", "Launch on Product Hunt"],
  "existing:seo": ["Rank on Google", "Get organic traffic", "Search engine optimization"],
  "existing:video_script": ["Make a demo video", "Record a reel"],
  "existing:investor_update": ["Report progress to investors", "Write an investor update"],
  "existing:build_plan": ["Build an MVP", "Plan a sprint", "Build my first version"],
  "existing:action_plan": ["Decide what to do next", "Break a task into steps", "Plan my day"],
  "visual:stress": ["Check deadlines", "Review my milestones"],
  "visual:pmf": ["Check product market fit", "Assess traction"],
  "visual:market": ["Monitor competitor changes", "Track competitor pricing"],
  "visual:investor": ["Show traction to investors", "Share metrics"],
  "tool:screenshot": ["Review my design", "Improve my UI", "Check a screenshot"],
};

const filler = new Set("i a an my me how can do to should the with for on from in of is want need".split(" "));
const terms = (text: string) => text.toLowerCase().replace(/\b1st\b/g, "first")
  .split(/[^\p{L}\p{N}]+/u).filter(w => w && !filler.has(w))
  .map(w => w.length > 3 && w.endsWith("s") && !w.endsWith("ss") ? w.slice(0, -1) : w);

// Keep direct label/blurb matches first. All meaningful words must occur
// together in one phrase so unrelated goals cannot combine into a hit.
export function searchByGoal(entries: CatalogEntry[], query: string) {
  const direct = searchCatalog(entries, query);
  const words = terms(query);
  if (!words.length) return direct;
  const matches = entries.filter(entry => !direct.includes(entry) &&
    [entry.label, entry.blurb, ...(toolGoals[entry.id] ?? [])].some(phrase => {
      const set = new Set(terms(phrase));
      return words.every(word => set.has(word));
    }));
  return [...direct, ...matches];
}
