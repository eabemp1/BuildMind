import {it,expect,vi} from "vitest";
const h=vi.hoisted(()=>({owner:"owner-A" as string|null}));
vi.mock("@/lib/supabase/server",()=>({createClient:async()=>({auth:{getUser:async()=>({data:{user:h.owner?{id:h.owner}:null},error:null})}})}));
vi.mock("@/components/work/WorkApp",()=>({default:()=>null}));
it("server WorkPage remounts WorkApp for changed or unverified owner even without an auth event",async()=>{
 const {default:WorkPage}=await import("@/app/work/page");
 const read=async()=>{const page=await WorkPage();return page.props.children;};
 const a=await read();expect(a.key).toBe("owner-A");expect(a.props.ownerId).toBe("owner-A");
 h.owner="owner-B";const b=await read();expect(b.key).toBe("owner-B");expect(b.props.ownerId).toBe("owner-B");expect(b.key).not.toBe(a.key);
 h.owner=null;const none=await read();expect(none.key).toBe("unverified");expect(none.props.ownerId).toBeNull();
});
