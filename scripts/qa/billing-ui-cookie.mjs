// Emit only an expiring synthetic SSR cookie to a private temporary fixture file.
import assert from "node:assert/strict";
import {createServerClient} from "@supabase/ssr";
const db="https://bm-billing-ui-fixture.supabase.co",cookies=new Map();
const supabase=createServerClient(db,"fixture-public",{cookies:{getAll:()=>[...cookies].map(([name,value])=>({name,value})),setAll:items=>{for(const{name,value,options}of items){if(options?.maxAge===0||!value)cookies.delete(name);else cookies.set(name,value);}}}});
const r=await supabase.auth.signInWithPassword({email:"free@fixture.invalid",password:"fixture-password-only"});
assert.equal(r.error,null);assert.equal(r.data.user?.id,"cccccccc-0000-4000-8000-000000000000");
assert.ok([...cookies].some(([k])=>k.includes("-auth-token")));
process.stdout.write(JSON.stringify([...cookies].map(([name,value])=>({name,value,url:"https://fixture-billing-ui:38445",sameSite:"Lax",secure:true}))));
