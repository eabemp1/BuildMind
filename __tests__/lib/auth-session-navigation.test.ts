import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
const F=vi.hoisted(()=>({signOut:vi.fn(),clear:vi.fn(),storage:vi.fn(),replace:vi.fn(),alert:vi.fn()}));
vi.mock("@/lib/supabase/client",()=>({createClient:()=>({auth:{signOut:F.signOut}})}));
vi.mock("@/lib/storage",()=>({storage:{onSignOut:F.storage}}));
vi.mock("@/lib/api",()=>({clearStoredToken:F.clear}));
import { signOutToLogin } from "@/lib/auth/sessionNavigation";
beforeEach(()=>{
 vi.resetAllMocks();vi.stubEnv("NODE_ENV","production");
 vi.stubGlobal("window",{localStorage:{getItem:()=>null},location:{replace:F.replace},alert:F.alert});
 F.signOut.mockResolvedValue({error:null});
});
afterEach(()=>{vi.unstubAllGlobals();vi.unstubAllEnvs()});
describe("browser session boundary",()=>{
 it("waits for real sign-out, clears local context, performs fresh document navigation",async()=>{
   await signOutToLogin();
   expect(F.signOut).toHaveBeenCalledTimes(1);
   expect(F.storage).toHaveBeenCalledTimes(1);expect(F.clear).toHaveBeenCalledTimes(1);
   expect(F.replace).toHaveBeenCalledWith("/auth/login");
   expect(F.signOut.mock.invocationCallOrder[0]).toBeLessThan(F.replace.mock.invocationCallOrder[0]);
 });
 it("does not claim logout or navigate when auth provider cannot end the session",async()=>{
   F.signOut.mockResolvedValue({error:new Error("fixture network")});
   await signOutToLogin();
   expect(F.alert).toHaveBeenCalled();expect(F.replace).not.toHaveBeenCalled();expect(F.clear).not.toHaveBeenCalled();
 });
});
