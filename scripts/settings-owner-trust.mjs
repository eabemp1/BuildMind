import assert from "node:assert/strict";
import {chromium} from "@playwright/test";
const ip=process.argv[2];assert.match(ip,/^\d+\.\d+\.\d+\.\d+$/);
const app="https://fixture-supabase:38445",db="https://bm-auth-fixture-20270101.supabase.co";
const browser=await chromium.launch({args:["--no-proxy-server","--host-resolver-rules=MAP fixture-supabase "+ip+", MAP bm-auth-fixture-20270101.supabase.co "+ip+", MAP * ~NOTFOUND"]});
const cors={"access-control-allow-origin":app,"access-control-allow-credentials":"true","access-control-allow-private-network":"true","access-control-allow-methods":"GET,HEAD,POST,PATCH,OPTIONS","access-control-allow-headers":"authorization,apikey,x-client-info,x-supabase-api-version,content-type,prefer,range,range-unit,accept,accept-profile,content-profile","access-control-expose-headers":"content-range"};
async function verify(width,height,dark){
  const context=await browser.newContext({viewport:{width,height},isMobile:width<760,hasTouch:width<760,ignoreHTTPSErrors:true,serviceWorkers:"block",reducedMotion:"reduce"});
  const page=await context.newPage();page.setDefaultTimeout(30000);
  await page.addInitScript(theme=>localStorage.setItem("bm_theme",theme),dark?"dark":"light");
  let profileReads=0,uid=null,release,fail=true,preferenceFail=true,readUnavailable=true;
  const gate=new Promise(r=>release=r),writes=[],preferences=[],errors=[];
  let profile={name:"Returning Founder",username:"cedar",bio:"Synthetic profile only",avatar_url:null,public_profile:false};
  const json=(route,status,value)=>route.fulfill({status,json:value,headers:cors});
  page.on("pageerror",e=>errors.push(e.message));
  await context.route("**/*",async route=>{
    const req=route.request(),u=new URL(req.url());
    if(![app,db].includes(u.origin))return ["data:","blob:"].includes(u.protocol)?route.continue():route.abort();
    if(u.origin===db&&u.pathname==="/rest/v1/profiles"){
      if(req.method()==="OPTIONS")return route.fulfill({status:204,headers:cors});
      if(req.method()==="GET"&&u.searchParams.get("select")==="name,username,bio,avatar_url,public_profile"){
        const id=u.searchParams.get("id")?.replace(/^eq\./,"");assert.match(id,/^[0-9a-f-]{36}$/);
        if(uid!==null)assert.equal(id,uid);uid=id;
        profileReads++;
        if(readUnavailable){await gate;return json(route,503,{message:"Synthetic unavailable"});}
        return json(route,200,[profile]);
      }
      if(req.method()==="GET"&&u.searchParams.get("username")!==null)return json(route,200,[]);
      if(req.method()==="POST"){
        const row=req.postDataJSON();assert.equal(row.id,uid);writes.push(row);
        if(fail){fail=false;return json(route,403,{message:"Synthetic denied"});}
        Object.assign(profile,row);return json(route,201,{id:uid});
      }
    }
    if(u.origin===app&&u.pathname.startsWith("/api/")&&new URL(page.url()).pathname==="/settings"){
      if(u.pathname==="/api/user/behavior-state"&&req.method()==="GET"&&u.searchParams.get("keys")==="ai_personality"){
        assert.equal(u.searchParams.get("expectedOwner"),uid??u.searchParams.get("expectedOwner"));
        return route.fulfill({json:{ok:true,ownerVerified:true,values:{ai_personality:"supportive"}}});
      }
      if(u.pathname==="/api/user/behavior-state"&&req.method()==="PATCH"){
        const payload=req.postDataJSON();
        if(payload?.values?.ai_personality){
          assert.equal(payload.expectedOwner,uid);preferences.push(payload);
          if(preferenceFail){preferenceFail=false;return route.fulfill({status:503,json:{ok:false}});}
          return route.fulfill({json:{ok:true}});
        }
      }
      // All app API traffic is intercepted; no provider or real database calls.
      return route.fulfill({json:{ok:true,values:{}}});
    }
    if(u.origin===app&&u.pathname.startsWith("/api/ai/"))return route.abort();
    return route.continue();
  });
  const btn=name=>page.getByRole("button",{name,exact:true});
  const field=placeholder=>page.getByPlaceholder(placeholder,{exact:true});
  const save=()=>btn("Save changes");
  const shot=async name=>{await page.waitForTimeout(400);await page.screenshot({path:"settings-trust-"+width+"-"+(dark?"dark":"light")+"-"+name+".png",fullPage:true,animations:"disabled"});assert.ok(await page.evaluate(()=>document.documentElement.scrollWidth<=innerWidth+1),"page horizontal overflow");};
  try{
    await page.goto(app+"/auth/login?next="+encodeURIComponent("/settings"),{waitUntil:"domcontentloaded",timeout:60000});
    await page.getByLabel(/^Email$/i).fill("qa@fixture.invalid");await page.getByLabel(/^Password$/i).fill("fixture-password-not-real");
    await btn("Sign In").click();await page.waitForURL(/\/settings(\?|$)/,{waitUntil:"domcontentloaded",timeout:90000});
    await page.getByText("Loading your profile…",{exact:true}).waitFor();
    assert.ok(await save().isDisabled());assert.equal(await field("Alex Johnson").count(),0);
    await shot("loading");release();
    await page.getByText(/Could not load your profile/).waitFor();
    assert.ok(await save().isDisabled());assert.equal(writes.length,0);await shot("unavailable");
    readUnavailable=false;await btn("Retry").click();
    await field("Alex Johnson").waitFor();assert.equal(await field("Alex Johnson").inputValue(),"Returning Founder");
    await field("Alex Johnson").fill("Edited Founder");
    await save().click();await page.getByText(/Could not save your profile/).waitFor();
    assert.equal(await field("Alex Johnson").inputValue(),"Edited Founder");assert.equal(await page.getByText("Saved",{exact:true}).count(),0);await shot("save-denied");
    await save().click();await page.getByText("Saved",{exact:true}).waitFor();
    assert.equal(writes.length,2);assert.equal(writes[1].name,"Edited Founder");assert.equal(writes[1].username,"cedar");
    await btn("Public Profile").click();
    await page.getByText("Public Founder Score",{exact:true}).waitFor();
    await page.getByText("Profile details",{exact:true}).waitFor({state:"detached"});
    await field("alexbuilds").waitFor();assert.equal(await field("alexbuilds").inputValue(),"cedar");
    await field("alexbuilds").fill("cedar-test");fail=true;
    await save().click();await page.getByText(/Could not save your public profile/).waitFor();
    assert.equal(await field("alexbuilds").inputValue(),"cedar-test");assert.equal(await page.getByText("Saved",{exact:true}).count(),0);await shot("public-denied");
    await save().click();await page.getByText("Saved",{exact:true}).waitFor();
    assert.equal(writes.length,4);assert.equal(writes[3].username,"cedar-test");assert.equal("name" in writes[3],false);
    await btn("AI Preferences").click();
    await page.getByText("AI Coach Personality",{exact:true}).waitFor();
    await page.getByText("Public Founder Score",{exact:true}).waitFor({state:"detached"});
    await page.getByRole("button",{name:/Challenger/}).click();
    await save().click();await page.getByText(/Could not save your preference/).waitFor();assert.equal(writes.length,4);
    await save().click();await page.getByText("Preference saved.",{exact:true}).waitFor();
    assert.equal(preferences.length,2);assert.equal(preferences[1].values.ai_personality,"challenger");assert.equal(writes.length,4);
    await shot("ai-confirmed");assert.deepEqual(errors,[]);
    console.log("PASS",width,dark?"dark":"light","real synthetic login, profile 503 failure/retry, draft retained on rejected write, confirmed scoped profile/public, AI only separate expected-owner PATCH, no provider or actual database writes");
  }catch(e){console.log("STATIC_DIAGNOSTIC",JSON.stringify({path:new URL(page.url()).pathname,profileReads,writes:writes.length,preferences:preferences.length,pageErrors:errors.length})); await page.screenshot({path:"settings-trust-"+width+"-failure.png",fullPage:true}).catch(()=>{});throw e;}
  finally{release();await context.close();}
}
try{for(const dims of [[1440,960,false],[390,844,true],[320,720,false]])await verify(...dims);}finally{await browser.close();}
