import {expect,it,vi} from "vitest";
const state=vi.hoisted(()=>({partial:false}));
vi.mock("@/lib/distribution/diagnose",()=>({runDiagnosis:vi.fn(),runReplyDraft:vi.fn()}));
vi.mock("@/lib/supabase/admin",()=>({createAdminClient:()=>({from:()=>{const q:any={select:()=>q,eq:()=>q,is:()=>q,order:()=>q,limit:async()=>({data:[{id:"fixture"}],error:null,count:state.partial?2:1})};return q;}})}));
import {list} from "@/lib/distribution/handlers";
it("returns a scoped complete list",async()=>{const r=await list({userId:"owner",promoterId:null},"all");expect(r.status).toBe(200);expect(await r.json()).toMatchObject({ok:true,drafts:[{id:"fixture"}]});});
it("does not present a partial source as a complete distribution dashboard",async()=>{state.partial=true;const r=await list({userId:"owner",promoterId:null},"all");expect(r.status).toBe(503);expect(await r.json()).not.toHaveProperty("drafts");});
