import {expect,it,vi} from "vitest";
const state=vi.hoisted(()=>({user:false,admin:false}));
vi.mock("@/app/api/ai/_planCheck",()=>({getRouteUser:async()=>state.user?{userId:"a"}:null}));
vi.mock("@/lib/server/adminAuth",()=>({isAdminUser:async()=>state.admin}));
vi.mock("@/lib/supabase/admin",()=>({createAdminClient:()=>{throw Error("must not mutate");}}));
import {POST} from "@/app/api/admin/plan-override/route";
it("holds override for all identities without touching billing",async()=>{expect((await POST()).status).toBe(403);state.user=true;expect((await POST()).status).toBe(403);state.admin=true;expect((await POST()).status).toBe(409);});
