// Only synthetic signed SSR sessions from the isolated disposable Auth fixture.
import assert from "node:assert/strict";
import {createServerClient} from "@supabase/ssr";
const db="https://bm-mission-auth-20270101.supabase.co",app="https://fixture-mission:38445",out={};
for(const [email,uid] of [["a@fixture.invalid","aaaaaaaa-0000-4000-8000-000000000000"],["b@fixture.invalid","bbbbbbbb-0000-4000-8000-000000000000"]]){
 const cookies=new Map(),supabase=createServerClient(db,"fixture-public",{cookies:{getAll:()=>[...cookies].map(([name,value])=>({name,value})),setAll:items=>{for(const {name,value,options} of items){if(options?.maxAge===0||!value)cookies.delete(name);else cookies.set(name,value)}}}});
 const r=await supabase.auth.signInWithPassword({email,password:"synthetic-password-only"});assert.equal(r.error,null);assert.equal(r.data.user.id,uid);
 out[uid]=[...cookies].map(([name,value])=>({name,value,url:app,sameSite:"Lax",secure:true}));
 assert.ok(out[uid].some(x=>x.name.includes("-auth-token")));
}
process.stdout.write(JSON.stringify(out));
