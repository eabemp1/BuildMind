import { describe, it, expect, vi, beforeEach } from "vitest";
import { NextRequest } from "next/server";
import { FakeDb } from "../helpers/fakeAdmin";
const h = vi.hoisted(() => ({ db: null as unknown, owner: "owner-a" as string | null, admin: vi.fn() }));
vi.mock("@/lib/supabase/server", () => ({createClient: async () => ({auth:{getUser: async () => ({data:{user:h.owner ? {id:h.owner} : null},error:null})}})}));
vi.mock("@/lib/supabase/admin", () => ({createAdminClient: () => {h.admin(); return h.db;}}));
import {GET,PATCH} from "@/app/api/user/behavior-state/route";
const read = (owner?: string) => GET(new NextRequest("http://localhost/api/user/behavior-state?keys=today_action_cache"+(owner ? "&expectedOwner="+owner : "")));
beforeEach(() => {h.owner="owner-a"; h.admin.mockClear(); h.db=new FakeDb({user_behavior_state:[{user_id:"owner-a",key:"today_action_cache",value:{action:"A"}},{user_id:"owner-b",key:"today_action_cache",value:{action:"B"}}]});});
describe("Today verified owner read and write",()=>{
 it("returns only the authenticated owner cache and the proof marker",async()=>{const r=await read("owner-a");expect(r.status).toBe(200);expect(await r.json()).toEqual({ok:true,ownerVerified:true,values:{today_action_cache:{action:"A"}}});});
 it("refuses stale owner before database access",async()=>{const r=await read("owner-b");expect(r.status).toBe(409);expect(h.admin).not.toHaveBeenCalled();});
 it("preserves legacy response without marker",async()=>{const r=await read();expect(await r.json()).toEqual({ok:true,values:{today_action_cache:{action:"A"}}});});
 it("fails closed without user",async()=>{h.owner=null;expect((await read("owner-a")).status).toBe(401);expect(h.admin).not.toHaveBeenCalled();});
 it("refuses stale owner writes before upsert",async()=>{const r=await PATCH(new NextRequest("http://localhost/api/user/behavior-state",{method:"PATCH",body:JSON.stringify({expectedOwner:"owner-b",values:{today_action_cache:null}})}));expect(r.status).toBe(409);expect(h.admin).not.toHaveBeenCalled();});
});
