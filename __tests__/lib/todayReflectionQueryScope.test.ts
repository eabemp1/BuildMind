import { readFileSync } from "node:fs";
import ts from "typescript";
import { describe, expect, it } from "vitest";

function reflectionQueryMethods(path: string) {
  const source = ts.createSourceFile(path, readFileSync(path, "utf8"), ts.ScriptTarget.Latest, true, ts.ScriptKind.TS);
  const queries: string[][] = [];
  function visit(node: ts.Node): void {
    if (ts.isCallExpression(node) && ts.isPropertyAccessExpression(node.expression) &&
        node.expression.name.text === "from" && node.arguments[0] &&
        ts.isStringLiteral(node.arguments[0]) && node.arguments[0].text === "reflections") {
      const methods: string[] = [];
      let call = node;
      while (ts.isPropertyAccessExpression(call.parent) && ts.isCallExpression(call.parent.parent)) {
        const member = call.parent;
        call = member.parent as ts.CallExpression;
        methods.push(member.name.text + ":" + call.arguments.map(arg => ts.isStringLiteral(arg) ? arg.text : arg.getText(source)).join(","));
      }
      queries.push(methods);
    }
    node.forEachChild(visit);
  }
  visit(source);
  return queries;
}

describe("all Today Reflection inputs stay on the selected project", () => {
  it.each([
    ["app/api/ai/today-action/route.ts", 3],
    ["lib/todayActionContext.ts", 3],
    ["lib/todayPersonalisationContext.ts", 2],
  ] as const)("requires owner and project on each Reflection query in %s", (file, count) => {
    const queries = reflectionQueryMethods(file);
    expect(queries).toHaveLength(count);
    for (const methods of queries) {
      expect(methods).toContain("eq:user_id,userId");
      expect(methods).toContain("eq:project_id,projectId");
      expect(methods.some(method => method.startsWith("or:"))).toBe(false);
    }
  });

  it("uses exact project matching for Founder Intelligence with a selected project", () => {
    const queries = reflectionQueryMethods("lib/founderIntelligence.ts");
    // The first query is the project-selected branch; the distinct projectless
    // branch intentionally remains account-level for non-Today callers.
    expect(queries).toHaveLength(2);
    expect(queries[0]).toContain("eq:user_id,userId");
    expect(queries[0]).toContain("eq:project_id,projectId");
    expect(queries[0].some(method => method.startsWith("or:"))).toBe(false);
  });
});
