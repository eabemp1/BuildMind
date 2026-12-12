import { describe, expect, it, vi } from "vitest";
import { evidenceRevision } from "@/lib/work/evidenceRevision";
import { saveEvidenceDraft, type EvidenceDraftStore, type EvidenceSaveReceipt } from "@/lib/work/evidenceDraft";

const inputs = { workId: "11111111-1111-4111-8111-111111111111", projectId: "22222222-2222-4222-8222-222222222222", experimentId: "33333333-3333-4333-8333-333333333333", evidenceId: "44444444-4444-4444-8444-444444444444", approved: true, action: "Ask one shop to try a manual queue.", measure: "Record whether they agree to try." };
const evidence = { kind: "conversation", status: "founder_report", synthetic: false, note: "PRIVATE original notes", source: "PRIVATE interview provenance", source_date: "2026-12-01" };
const req = { ...inputs, evidenceRevision: await evidenceRevision(evidence) };
function fixture() {
  return {
    evidence: vi.fn(async () => evidence as typeof evidence | null),
    commit: vi.fn(async (..._args: Parameters<EvidenceDraftStore["commit"]>) => "created" as EvidenceSaveReceipt),
  } satisfies EvidenceDraftStore;
}
describe("manual evidence to Work draft", () => {
  it("requires explicit approval before any read or write", async () => {
    const db = fixture();
    expect((await saveEvidenceDraft("account", { ...req, approved: false }, db)).status).toBe(400);
    expect(db.evidence).not.toHaveBeenCalled();
    expect(db.commit).not.toHaveBeenCalled();
  });
  it("passes exact owner, project, experiment and approved evidence to the sole atomic write", async () => {
    const db = fixture();
    const res = await saveEvidenceDraft("account", req, db);
    expect(res).toEqual({ status: 201, id: req.workId, workHref: "/work?item=" + req.workId });
    expect(db.evidence).toHaveBeenCalledWith("account", req.projectId, req.experimentId, req.evidenceId);
    expect(db.commit).toHaveBeenCalledTimes(1);
    expect(db.commit).toHaveBeenCalledWith("account", req, {
      kind:evidence.kind,status:evidence.status,note:evidence.note,source:evidence.source,source_date:evidence.source_date,
    });
    expect(JSON.stringify(res)).not.toContain("PRIVATE");
  });
  it.each([["not_found",404],["conflict",409],["changed",412],["ineligible",422],["replayed",200]] as const)("honours the database receipt %s", async (status, code) => {
    const db = fixture(); db.commit.mockResolvedValue(status);
    expect((await saveEvidenceDraft("account", req, db)).status).toBe(code);
  });
  it.each([null, { ...evidence, note: "Changed underlying notes" }])("supplies no matching review when the source is absent or changed", async (row) => {
    const db = fixture(); db.evidence.mockResolvedValue(row);
    db.commit.mockResolvedValue("not_found");
    expect((await saveEvidenceDraft("account", req, db)).status).toBe(404);
    expect(db.commit).toHaveBeenCalledWith("account", req, null);
  });
  it("does not return a Work link on missing migration or unrecognized result", async () => {
    const db = fixture();
    db.commit.mockImplementationOnce(async () => { throw new Error("offline"); });
    expect(await saveEvidenceDraft("account", req, db)).toEqual({ status: 503 });
    db.commit.mockResolvedValue("mystery" as EvidenceSaveReceipt);
    expect(await saveEvidenceDraft("account", req, db)).toEqual({ status: 503 });
  });
});
