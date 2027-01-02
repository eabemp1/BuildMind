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

/** A small, observable win. This is guidance, never a claim that a tool
 * has run or that a founder has completed an action. */
export const firstWin: Record<string, [step: string, evidence: string]> = {
  whatsapp_message: ["Ask one person for a concrete next step, like a ten-minute call.", "Did they suggest a time, decline or leave the question open?"],
  email_sequence: ["Test the first email with one suitable recipient.", "Which question, if any, did they answer?"],
  partner_pitch: ["Choose one community and ask the organiser for permission to share.", "Note the organiser’s answer and any conditions."],
  survey: ["Ask one person to complete the survey while thinking aloud.", "Write down the first question they found unclear."],
  moat_canvas: ["Choose the advantage your strongest competitor would find hardest to copy.", "Find one example that supports or weakens that claim."],
  objection_sheet: ["Try one answer to a concern a buyer actually raised.", "Did their concern change or stay the same?"],
  one_pager: ["Give someone 30 seconds with the overview, then hide it.", "Ask them who it helps and what changes for that person."],
  faq: ["Give one repeated customer question to someone using the FAQ.", "Could they answer it without asking for help?"],
  pricing_page: ["Ask one buyer to choose a plan for their situation.", "Which detail settled the choice or prevented it?"],
  onboarding_email: ["Give a new user the welcome email without extra instructions.", "What was the first thing they tried?"],
  announcement: ["Show the announcement to someone who has used the old version.", "Can they describe what changed and how to try it?"],
  pitch_outline: ["Talk through the first three slides with a listener.", "Ask them to name the customer and the problem from memory."],
  application: ["Check one answer against the programme’s selection criteria.", "Mark the strongest supporting fact and one missing detail."],
  investor_intro: ["Choose one investor whose stated interests fit the product.", "Write down the specific investment or thesis that makes it a fit."],
  prd: ["Give a teammate one feature and a concrete example of its use.", "Do you agree on what would count as finished?"],
  job_post: ["Ask a potential applicant to describe their first deliverable.", "Note any mismatch in scope, time or budget."],
  content_calendar: ["Choose one question a customer asked and turn it into the first post.", "Count replies that describe the same problem."],
  "existing:outreach": ["Pick one person with a recent example of the problem. Ask about that example.", "Record their reply or mark that you’re still waiting."],
  "existing:prospects": ["Find one person who recently described the problem in their own words.", "Keep the source, the date and the workaround they mentioned. You can do this before sending a message."],
  "existing:validation_kit": ["Ask one person to walk you through the last time this happened.", "What did they do, and what did it cost in time or money?"],
  "existing:competitor_brief": ["Compare one competing product against a task your customer already does.", "Keep the source and the step each product handles differently."],
  "existing:pricing_test": ["Describe one offer at a specific price to a potential buyer.", "Did they agree to a next step, ask a question or decline?"],
  "existing:landing": ["Show the page to a first-time visitor without explaining it.", "What did they expect to happen when they clicked?"],
  "existing:post": ["Share one specific problem with a relevant audience.", "Did anyone describe a similar experience?"],
  "existing:launch_plan": ["Choose one launch channel and one action for visitors.", "Count visitors who took that action in the first day."],
  "existing:seo": ["Compare the page outline with a question customers actually search for.", "Which section gives a direct answer?"],
  "existing:video_script": ["Read the opening aloud to a potential user.", "What do they expect the rest of the video to show?"],
  "existing:investor_update": ["Check the most important number against the last update.", "Keep the two dates, the change and its source."],
  "existing:build_plan": ["Pick the smallest feature that lets someone finish a task.", "Write one test that shows the task is complete."],
  "existing:action_plan": ["Choose a step you can finish in the next 15 minutes.", "What will exist at the end that you can show someone?"],
  "visual:stress": ["Look at the nearest milestone with a dependency.", "Which missing input puts the date at risk?"],
  "visual:pmf": ["Choose one sign of fit that still lacks evidence.", "Find an example of a customer returning without a reminder."],
  "visual:market": ["Check one reported change against the competitor’s public page.", "Save the date, link and the exact detail that changed."],
  "visual:investor": ["Choose a measure of traction you can explain in one sentence.", "Check the period and source before sharing the number."],
  "tool:screenshot": ["Review one screen where a new visitor has to make a choice.", "Identify the first action a visitor should notice and test whether they see it."],
};
