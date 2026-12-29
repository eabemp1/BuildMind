import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";
const css=readFileSync("app/globals.css","utf8");
const palette=(selector:string)=>Object.fromEntries([...css.match(new RegExp(selector+"\\s*\\{([^}]+)\\}"))![1].matchAll(/(--bm-[\w-]+):\s*(#[0-9a-fA-F]{6})\s*;/g)].map(m=>[m[1],m[2]]));
const luminance=(hex:string)=>hex.slice(1).match(/../g)!.map(c=>parseInt(c,16)/255).map(c=>c<=0.04045?c/12.92:((c+0.055)/1.055)**2.4).reduce((s,c,i)=>s+c*[0.2126,0.7152,0.0722][i],0);
const ratio=(a:string,b:string)=>{const x=luminance(a),y=luminance(b);return (Math.max(x,y)+0.05)/(Math.min(x,y)+0.05)};
describe("readability tokens",()=>{
  const dark=palette(":root"), light={...dark,...palette("\\.light-mode")};
  for (const [name,tokens] of [["dark",dark],["light",light]] as const) it(`${name} neutral text stays legible across the standard surfaces and gold button`,()=>{
    for(const fg of ["--bm-text","--bm-text2","--bm-text3","--bm-text4","--bm-accent-text"]) for(const bg of ["--bm-bg","--bm-bg2","--bm-bg3","--bm-bg4","--bm-bg5"]) expect(ratio(tokens[fg],tokens[bg]),`${fg} vs ${bg}`).toBeGreaterThanOrEqual(4.5);
    expect(ratio(tokens["--bm-on-accent"],tokens["--bm-accent"])).toBeGreaterThanOrEqual(4.5);
  });
});
