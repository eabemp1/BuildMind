import React, { Suspense } from "react";
import WorkApp from "@/components/work/WorkApp";
import { createClient } from "@/lib/supabase/server";
import { workOutcomePilotEnabledFor } from "@/lib/work/outcomePilot";

export const metadata = { title: "Work · BuildMind" };
export const dynamic = "force-dynamic";

export default async function WorkPage() {
  let outcomePilotEnabled = false;
  if (process.env.WORK_OUTCOME_LINEAGE === "1") {
    try {
      const supabase = await createClient();
      const { data: { user }, error } = await supabase.auth.getUser();
      outcomePilotEnabled = !error && workOutcomePilotEnabledFor(user?.id);
    } catch { /* unavailable identity is not admitted */ }
  }
  return <Suspense fallback={null}><WorkApp outcomePilotEnabled={outcomePilotEnabled} surveyEvidenceEnabled={outcomePilotEnabled && process.env.WORK_SURVEY_EVIDENCE === "1"} /></Suspense>;
}
