import React, { Suspense } from "react";
import WorkApp from "@/components/work/WorkApp";
import { createClient } from "@/lib/supabase/server";
import { workOutcomePilotEnabledFor } from "@/lib/work/outcomePilot";
import { pilotOwner } from "@/lib/work/missions/policy";

export const metadata = { title: "Work · BuildMind" };
export const dynamic = "force-dynamic";

export default async function WorkPage() {
  let ownerId: string | null = null;
  try {
    const supabase = await createClient();
    const { data: { user }, error } = await supabase.auth.getUser();
    if (!error && user) ownerId = user.id;
  } catch { /* unverified identity is not admitted */ }
  const missionPreview=!!ownerId&&process.env.WORK_MISSION_UI_PREVIEW==="1";
  const missionPilot=!!ownerId&&!missionPreview&&process.env.WORK_MISSIONS_UI_TEST_ONLY==="1"&&pilotOwner(ownerId);
  return <Suspense fallback={null}><WorkApp missionPreview={missionPreview} missionPilot={missionPilot} key={ownerId ?? "unverified"} ownerId={ownerId} outcomePilotEnabled={workOutcomePilotEnabledFor(ownerId ?? undefined)} surveyEvidenceEnabled={workOutcomePilotEnabledFor(ownerId ?? undefined) && process.env.WORK_SURVEY_EVIDENCE === "1"} interviewSaveEnabled={process.env.WORK_INTERVIEW_STARTER_SAVE === "1"} /></Suspense>;
}
