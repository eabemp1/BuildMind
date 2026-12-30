import { readFileSync } from "node:fs";
import ts from "typescript";
import { describe, expect, it } from "vitest";
import { describeFirstActionBlocker } from "../../lib/onboarding/firstAction";

function actualCode(path: string, fn: string) {
  const src = ts.createSourceFile(path, readFileSync(path,"utf8"), ts.ScriptTarget.Latest, true);
  let found: string | undefined;
  function walk(node: ts.Node) {
    if (ts.isFunctionDeclaration(node) && node.name?.text === fn) found = node.getText(src);
    ts.forEachChild(node,walk);
  }
  walk(src);
  if (!found) throw new Error(fn + " not found");
  return ts.transpile(found, {target:ts.ScriptTarget.ES2022,module:ts.ModuleKind.CommonJS}).replace(/^(?:"use strict";\s*)?(?:Object\.defineProperty\(exports[^\n]+\n)?(?:exports\.\w+ = \w+;\n)?/,"");
}

describe("onboarding feeds the existing project-scoped Today context", () => {
  it.each([
    [["I need customers", "No budget for this"], "I need customers. No budget for this."],
    [["Don't know if people want this", "Too little time"], "Don't know if people want this. Too little time."],
    [["A competitor is ahead of me"], "A competitor is ahead of me."],
    [["Production costs are too high", "I don't have the tools or help I need"], "Production costs are too high. I don't have the tools or help I need."],
    [["I need customers","A competitor is ahead of me"], null],
    [['Untrusted raw note "quote"'], null],
  ] as const)("uses only a supported primary blocker and explicit resource limits: %j", (worries, expected) => {
    expect(describeFirstActionBlocker(worries)).toBe(expected);
  });

  it("passes the allowlisted Today blocker into onboarding project creation", () => {
    expect(actualCode("app/onboarding/page.tsx","saveOnboarding")).toMatch(/biggest_blocker:\s*describeFirstActionBlocker\(resolvedWorries\)/);
  });

  it("sends the blocker in the original owned project insert, not account metadata", async () => {
    let inserted: Record<string, unknown> | undefined;
    const stop = new Error("insert captured; no remote calls");
    const make = new Function("exports","getCurrentUser","ensureUserProfile","createClient",actualCode("lib/data/projects.ts","createProjectWithRoadmap")+"\nreturn createProjectWithRoadmap;");
    const create = make({},async()=>({id:"authenticated-owner"}),async()=>{},()=>({from:(table:string)=>{
      expect(table).toBe("projects");
      return {insert:(x:Record<string,unknown>)=>{inserted=x; throw stop;}};
    }}));
    await expect(create({project_name:"test",idea_description:"one idea",target_users:"editors",problem:"one problem",biggest_blocker:"  I need customers.  "})).rejects.toBe(stop);
    expect(inserted).toMatchObject({user_id:"authenticated-owner",biggest_blocker:"I need customers."});
  });
});
