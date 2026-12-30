import {readFileSync} from "node:fs";
import {expect,it} from "vitest";
import {WORK_SPECS} from "@/lib/work/registry";
it("SQL reservation doc kinds exactly match catalog sections",()=>{
 const text=readFileSync("supabase/migrations/20261230123000_work_document_reservations.sql","utf8");
 const match=text.match(/select array\[(.*?)\]::text\[\]/);
 const kinds=match?.[1].split(",").map(x=>x.replace(/'/g,"")).sort();
 expect(kinds).toEqual(WORK_SPECS.filter(x=>x.shape==="sections").map(x=>x.id).sort());
});
