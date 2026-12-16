import { expect, it } from "vitest";
import { checkOutcome } from "@/lib/today/outcomeCheck";
const sample = {outcome:"completed" as const,what_tried:"I drafted two messages.",what_happened:"I sent none."};
it("does not count preparing a draft as sending",()=>expect(checkOutcome({...sample,taskText:"Send 2 outreach messages."}).outcome).toBe("partial"));
it("still completes a drafting-only task",()=>expect(checkOutcome({...sample,taskText:"Draft 2 outreach messages."}).outcome).toBe("completed"));
it("no replies does not mean nothing was sent",()=>expect(checkOutcome({outcome:"completed",what_happened:"I sent two messages and nobody replied.",taskText:"Send 2 outreach messages."}).outcome).toBe("completed"));
