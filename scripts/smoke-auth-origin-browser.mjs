// Actual mobile Chromium against the compiled app and synthetic provider only.
import assert from "node:assert/strict";
import { chromium } from "@playwright/test";
const ip=process.argv[2];
assert.match(ip,/^\d+\.\d+\.\d+\.\d+$/);
const app="https://fixture-supabase:38445",db="https://bm-auth-fixture-20270101.supabase.co";
const browser=await chromium.launch({headless:true,args:["--no-sandbox","--no-proxy-server","--host-resolver-rules=MAP fixture-supabase "+ip+", MAP bm-auth-fixture-20270101.supabase.co "+ip+", MAP * ~NOTFOUND"]});
const context=await browser.newContext({viewport:{width:412,height:915},deviceScaleFactor:2,isMobile:true,hasTouch:true,ignoreHTTPSErrors:true});
const navigations=[],external=[],devAuth=[];
await context.route("**/*",async route=>{
 const u=new URL(route.request().url());
 if(u.origin===app||u.origin===db){
  if(u.pathname==="/api/dev-auth")devAuth.push(u.pathname);
  if(u.origin===app&&u.pathname.startsWith("/api/ai/"))return route.abort();
  return route.continue();
 }
 if(["data:","blob:"].includes(u.protocol))return route.continue();
 if(route.request().isNavigationRequest())external.push(u.origin);
 return route.abort();
});
const page=await context.newPage();
page.on("dialog",d=>d.dismiss());
page.on("framenavigated",frame=>{if(frame===page.mainFrame())navigations.push(new URL(frame.url()).origin);});
async function login(target,expected){
 await page.goto(app+target,{waitUntil:"domcontentloaded",timeout:60000});
 await page.getByLabel(/email/i).fill("qa@fixture.invalid",{timeout:60000});
 await page.getByLabel(/password/i).fill("fixture-password-not-real");
 await page.locator("form").getByRole("button",{name:"Sign In",exact:true}).click();
 await page.waitForURL(url=>url.origin===app&&url.pathname===expected,{timeout:90000});
}
async function logout(){
 await page.getByRole("button",{name:"Account menu"}).click({timeout:60000});
 await page.getByRole("button",{name:"Logout",exact:true}).click();
 await page.waitForURL(url=>url.origin===app&&url.pathname==="/auth/login",{timeout:90000});
 const auth=(await context.cookies(app)).filter(c=>c.name.includes("-auth-token")&&!c.name.includes("code-verifier"));
 assert.equal(auth.length,0,"Auth cookies must be removed on the document boundary");
}
try {
 await page.goto(app+"/today",{waitUntil:"domcontentloaded",timeout:60000});
 await page.waitForURL(url=>url.origin===app&&url.pathname==="/auth/login",{timeout:60000});
 await login("/auth/login","/today");console.log("PASS first password sign-in behind private listener");
 await logout();console.log("PASS sign-out cleared cookies and reached same-origin login");
 await login("/auth/login?next="+encodeURIComponent("/settings?section=profile"),"/settings");
 assert.equal(new URL(page.url()).searchParams.get("section"),"profile");
 console.log("PASS first attempt after logout preserves approved origin and next query");
 await logout();
 await page.getByRole("button",{name:"Continue with Google"}).click({timeout:60000});
 await page.waitForURL(url=>url.origin===app&&url.pathname==="/today",{timeout:90000});
 const audit=await page.evaluate(async url=>await (await fetch(url)).json(),db+"/fixture/audit");
 assert.equal(audit.password,2);assert.equal(audit.logout,2);assert.equal(audit.authorize,1);assert.equal(audit.pkce,1);
 assert.equal(devAuth.length,0,"No production dev-auth credential POST");
 assert.deepEqual(external,[],"No unapproved navigation, including the private listener");
 assert.ok(navigations.every(o=>o===app||o===db||o==="null"));
 console.log("PASS actual OAuth PKCE callback exchange, apex-equivalent app origin, zero external navigation");
 console.log("Synthetic operation counts",JSON.stringify(audit));
}finally{await browser.close();}
