import { timingSafeEqual } from "node:crypto";
import { UUID } from "./contract";

export function pilotUsers(env:Record<string,string|undefined>=process.env):string[]{
 if(env.WORK_MISSIONS_TEST_ONLY!=="1")return [];
 const values=(env.WORK_MISSIONS_TEST_USERS??"").split(",").map(x=>x.trim().toLowerCase());
 if(!values.length||values.length>10||values.some(v=>!UUID.safeParse(v).success)||new Set(values).size!==values.length)return [];
 return values;
}
export function pilotOwner(owner:string,env:Record<string,string|undefined>=process.env){return pilotUsers(env).includes(owner.toLowerCase());}
export function workerEnabled(env:Record<string,string|undefined>=process.env){return env.WORK_MISSIONS_WORKER_TEST_ONLY==="1"&&pilotUsers(env).length>0;}
export function workerAuthorized(request:Request,env:Record<string,string|undefined>=process.env){
 const secret=env.CRON_SECRET??"",provided=request.headers.get("authorization")??"";
 if(!/^\S{32,}$/.test(secret))return false;
 const expected=Buffer.from("Bearer "+secret),actual=Buffer.from(provided);
 return expected.length===actual.length&&timingSafeEqual(expected,actual);
}
export function allowedMissionOrigin(request:Request,env:Record<string,string|undefined>=process.env){
 const raw=env.APP_URL??env.NEXT_PUBLIC_APP_URL,origin=request.headers.get("origin");
 if(!raw||!origin)return false;
 try{const u=new URL(raw);if(u.username||u.password||u.pathname!=="/"||u.search||u.hash||u.hostname==="0.0.0.0")return false;
 if(u.protocol!=="https:"&&(env.NODE_ENV==="production"||u.protocol!=="http:"||!["localhost","127.0.0.1"].includes(u.hostname)))return false;
 const target=["buildmind.live","www.buildmind.live"].includes(u.hostname)?"https://buildmind.live":u.origin;
 return origin===target;
 }catch{return false;}
}
