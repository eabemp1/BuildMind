import { describe, expect, it } from "vitest";
import { allNamedPlatforms, ALLOWED_PLATFORMS } from "@/lib/today/platformInText";
import { chooseTodayChannel, cohereTodayPresentation, hasChannelConflict, repairAddedChannel } from "@/lib/today/channelCoherence";
import { composeConcreteTask } from "@/lib/today/compose";
import { assessTaskQuality, planTodayMission, missionMeta, type Mission } from "@/lib/todayMission";
import { buildLedger, factsPromptBlock, findContradictions } from "@/lib/today/facts";
import { deriveFounderState, founderStatePromptBlock, fitMissionToState } from "@/lib/founderState";
import { loadFounderState } from "@/lib/server/founderStateLoad";
import { buildTodayActionCacheFromBriefing } from "@/lib/todayActionCache";

const tweet = "Draft and post 3 distinct tweets tagging specific founders to ask what they did the last time this problem came up";
const first = "Open Twitter and type the first tweet tagging the first founder.";
const wrong = tweet + " — on WhatsApp.";
const mission = {kind:"outreach",requires:missionMeta("outreach").requires} as Mission;
const publish = {kind:"publish",requires:missionMeta("publish").requires} as Mission;
const qctx = {targetUsers:"founders",recentTasks:[]};
const base = {action:wrong,platform:"WhatsApp",firstStep:first,message:"What happened the last time you faced this problem?",doneWhen:"Three tweets posted.",missionKind:"outreach",why:"Because it tests a real problem.",hasDraft:true,log_row_id:"canonical-receipt-fixture"};

describe("channel alias and exact screenshot regression",()=>{
  it.each(["Tweet at 3 founders","Draft 3 tweets tagging founders","Retweet a useful founder reply","Open X","Find founders on X","Open x.com","Post on Twitter/X","Twitter and X.com tweets"])("collapses %s to one Twitter channel",t=>{
    expect(allNamedPlatforms(t,ALLOWED_PLATFORMS)).toEqual(["Twitter"]);
  });
  it.each(["Set x to 3","Solve x + y = 4","Open the x coordinate selector","Build a component named Xyz"])("does not confuse %s with a social platform",t=>{
    expect(allNamedPlatforms(t)).toEqual([]);
  });
  it("keeps tweet action and Twitter first step, regardless of stale WhatsApp metadata",()=>{
    const task = composeConcreteTask({task:tweet,first_step:first,platform:"WhatsApp",rationale:"Learn what founders tried",count:3},mission);
    expect(task).toEqual({task:tweet,platform:"Twitter",count:3});
  });
  it("repair of the exact injected suffix does not mutate the stored identity",()=>{
    const out=cohereTodayPresentation(base);
    expect(out.action).toBe(tweet+".");
    expect(out.platform).toBe("Twitter");
    expect(out.firstStep).toBe(first);
    expect(out.doneWhen).toBe(base.doneWhen);
    expect(out.message).toBe(base.message);
    expect(out.log_row_id).toBe(base.log_row_id);
    expect(base.action).toBe(wrong);
    expect(base.platform).toBe("WhatsApp");
    expect(cohereTodayPresentation(out)).toEqual(out);
  });
  it("repairs the actual normalized hyphen variant while never deleting honest multi-channel prose",()=>{
    expect(repairAddedChannel(tweet+" - on WhatsApp.")).toBe(tweet+".");
    expect(repairAddedChannel("Compare Twitter and WhatsApp replies.")).toBe("Compare Twitter and WhatsApp replies.");
    expect(repairAddedChannel(tweet+" — on Twitter.")).toBe(tweet+" — on Twitter.");
  });
  it("chooses one channel from the first move when title omitted it, not stale metadata",()=>{
    expect(composeConcreteTask({task:"Ask 3 founders what they did last time",first_step:"Open LinkedIn and find the first founder",platform:"WhatsApp",rationale:"x",count:3},mission)).toEqual({task:"Ask 3 founders what they did last time — on LinkedIn.",platform:"LinkedIn",count:3});
  });
  it("does not introduce a random channel when neither context nor candidate names one",()=>{
    const result=composeConcreteTask({task:"Ask 3 founders what they tried",rationale:"x"},mission);
    expect(result.platform).toBe("");
    expect(result.task).not.toContain("WhatsApp");
    const q=assessTaskQuality({task:result.task,done_when:"Three messages sent",first_step:"Write the first question",draft:"Could you tell me about the last time this problem came up?"},mission,qctx);
    expect(q.hardFails).toContain("missing_platform");
    expect(chooseTodayChannel({action:"Ask the first founder",platform:"LinkedIn or WhatsApp"})).toBeNull();
  });
  it("honors a founder's explicit unavailable channel even when task says tweets rather than Twitter",()=>{
    const ledger=buildLedger([{created_at:new Date().toISOString(),note:"I don't have access to Twitter."}]);
    expect(findContradictions(tweet,ledger).map(x=>x.fact)).toContain("no_access");
  });
  it("permits an existing reachable app/group as a concrete choice, not a fabricated platform",()=>{
    const q=assessTaskQuality({task:"Message 3 founders on whichever app you already use with them, asking about their latest problem",first_step:"List the 3 reachable founders",done_when:"Three messages sent",draft:"What happened the last time this problem came up?"},mission,qctx);
    expect(q.hardFails).not.toContain("missing_platform");
    const p=assessTaskQuality({task:"Publish one useful question in a group where they already talk",first_step:"Choose the known group where they talk",done_when:"One question posted",draft:"What did you do the last time this problem came up?"},publish,qctx);
    expect(p.hardFails).not.toContain("missing_platform");
  });
  it("does not append an unnecessary number for publishing",()=>{
    expect(composeConcreteTask({task:"Publish the short lesson on Twitter",rationale:"x"},publish).task).toBe("Publish the short lesson on Twitter");
  });
  it("never rejects a product engineering task just for mentioning integrations",()=>{
    const action="Build the Twitter and WhatsApp integration comparison page.";
    expect(cohereTodayPresentation({action,missionKind:"build",platform:"",message:""}).action).toBe(action);
    expect(hasChannelConflict({action,missionKind:"build",firstStep:"Open GitHub and find the feature"})).toBe(false);
  });
});

describe("same destination throughout the recommendation",()=>{
 it.each([
   {firstStep:"Open WhatsApp and draft a message."},
   {doneWhen:"Three messages sent on LinkedIn."},
   {message:"Please DM me on WhatsApp."},
   {action:"Post 3 tweets and message 3 founders on WhatsApp."},
 ])("rejects incompatible generated instructions %j without a paid retry",fields=>{
   const data={...base,action:tweet,platform:"Twitter",...fields};
   expect(hasChannelConflict(data)).toBe(true);
   const q=assessTaskQuality({task:data.action,platform:data.platform,first_step:data.firstStep,done_when:data.doneWhen,draft:data.message},mission,qctx);
   expect(q.hardFails).toContain("channel_conflict");
 });
 it("allows a real message that simply describes a product's WhatsApp integration",()=>{
   expect(hasChannelConflict({...base,action:tweet,platform:"Twitter",message:"Our product supports WhatsApp integrations. What problem is hardest for you?"})).toBe(false);
 });
 it("isolates stale step and draft instructions in legacy view without altering raw receipt data",()=>{
   const raw={...base,action:tweet,firstStep:"Open WhatsApp and pick the first chat.",doneWhen:"Three posts on LinkedIn.",message:"Please DM me on WhatsApp."};
   const out=cohereTodayPresentation(raw);
   expect(out.firstStep).toContain("Twitter");
   expect(out.firstStep).not.toContain("WhatsApp");
   expect(out.doneWhen).toBe("");
   expect(out.message).toBe("");
   expect(out.hasDraft).toBe(false);
   expect(raw.firstStep).toContain("WhatsApp");
 });
 it("does not mistake a call's subject or a stated choice of existing contacts for another specific destination",()=>{
   expect(allNamedPlatforms("Call 2 founders on WhatsApp")).toEqual(["WhatsApp"]);
   expect(allNamedPlatforms("Arrange a video call on Zoom")).toEqual(["Zoom"]);
   expect(cohereTodayPresentation({action:"Message one founder on whichever app you already use",platform:"WhatsApp or LinkedIn",missionKind:"outreach"}).platform).toBe("");
 });
 it("uses exact task channel for briefing cache; no fake platform for a build task",()=>{
   const project={id:"test",title:"BuildMind",target_users:"founders"};
   const a=buildTodayActionCacheFromBriefing({briefing:{action:wrong},project,stage:"Growth"});
   expect(a.data.action).toBe(tweet+".");
   expect(a.data.platform).toBe("Twitter");
   expect(buildTodayActionCacheFromBriefing({briefing:{action:"Write one onboarding goal"},project,stage:"Idea"}).data.platform).toBe("");
 });
});

describe("evidence, not invented timezone or traction",()=>{
 it("uses zero contacts as uncertainty, not a fabricated founder admission",()=>{
   const ledger=buildLedger([], {knownContacts:0});
   const fact=ledger.facts.find(f=>f.kind==="no_users");
   expect(fact?.inferred).toBe(true);
   expect(factsPromptBlock(ledger)).toContain("User count is unknown");
   expect(factsPromptBlock(ledger)).toContain("record coverage");
   const signals={stage:"Growth",recentTasks:[],avoidance:[],blockers:[],activeGoals:[],noUsers:true,noUsersInferred:true};
   const m=planTodayMission(signals);
   expect(m.reasons.join(" ")).toContain("no confirmed user records");
   expect(m.reasons.join(" ")).not.toContain("You said you have no users");
   expect(planTodayMission({...signals,noUsersInferred:false}).reasons.join(" ")).toContain("You said you have no users yet");
 });
 it("unknown clock and invalid hour can't invent a night signal",async()=>{
   for(const hour of [undefined,null,-1,24,23.5]){
     const state = await loadFounderState(null,"fixture",{clientHour:hour,now:Date.UTC(2027,0,1,1)});
     expect(state.lateNight).toBe(false);
     expect(state.reasons.join(" ")).not.toMatch(/night|late/i);
   }
   expect(deriveFounderState({localHour:1}).lateNight).toBe(true);
 });
 it("retains short-task sizing for real late hour but cache copy doesn't assert that hour now",()=>{
   const state=deriveFounderState({localHour:1});
   const m=planTodayMission({stage:"Growth",recentTasks:[],avoidance:[],blockers:[],activeGoals:[],noUsers:true});
   const fitted=fitMissionToState(m,state);
   expect(fitted.minutes).toBeLessThanOrEqual(state.maxMinutes);
   expect(fitted.reasons.join(" ")).not.toMatch(/middle of the night|very late/);
   expect(founderStatePromptBlock(state,{durable:true})).not.toMatch(/middle of the night/);
   const out=cohereTodayPresentation({...base,missionReasons:["It's the middle of the night where you are. So this is a lighter slice of work that still matters."]});
   expect(out.missionReasons).toEqual(["This is a lighter slice of work that still matters."]);
 });
});
