// @vitest-environment jsdom
import React,{act} from "react";
import { createRoot } from "react-dom/client";
import { afterEach,beforeEach,describe,expect,it,vi } from "vitest";
import { webcrypto,createHash } from "node:crypto";
import SurveyWorkspace from "@/components/work/SurveyWorkspace";
import SurveyEvidenceLink from "@/components/work/SurveyEvidenceLink";
import { canonicalSurveyPayload } from "@/lib/work/surveyEvidence";
(globalThis as any).IS_REACT_ACT_ENVIRONMENT=true;
const workId="aaaaaaaa-1111-4111-8111-111111111111",projectId="aaaaaaaa-2222-4222-8222-222222222222",experimentId="aaaaaaaa-3333-4333-8333-333333333333";
const payload={title:"Survey",sections:[{heading:"Questions",bullets:["What did you do?"]}]};
const revision=createHash("sha256").update(canonicalSurveyPayload(payload)).digest("hex");
describe("survey evidence explicit user choice",()=>{
  let host:HTMLDivElement,root:ReturnType<typeof createRoot>;const fetcher=vi.fn();
  beforeEach(()=>{host=document.createElement("div");document.body.append(host);root=createRoot(host);vi.stubGlobal("crypto",webcrypto);vi.stubGlobal("fetch",fetcher);fetcher.mockReset();});
  afterEach(async()=>{await act(async()=>root.unmount());host.remove();vi.unstubAllGlobals();});
  const render=async(answered=1,sessionRevision=1)=>act(async()=>root.render(<SurveyEvidenceLink {...{workId,projectId,payload,answered,sessionRevision}}/>));
  const button=(text:string)=>Array.from(host.querySelectorAll("button")).find(x=>x.textContent===text)!;
  const click=async(text:string)=>act(async()=>button(text).click());
  const select=async(label:string,value:string)=>{
    const query=()=>host.querySelector('select[aria-label="'+label+'"]') as HTMLSelectElement|null;
    // WebCrypto digest is asynchronous native work; act(click) does not guarantee
    // its promise has resolved when worker contention delays it.
    for(let i=0;i<100&&!query();i++)await act(async()=>{await new Promise(r=>setTimeout(r,10));});
    const el=query();expect(el).not.toBeNull();
    await act(async()=>{el!.value=value;el!.dispatchEvent(new Event("change",{bubbles:true}));});
  };
  const checks=()=>Array.from(host.querySelectorAll("input[type=checkbox]")) as HTMLInputElement[];
  it("does not render the link or request evidence for the default-off workspace",async()=>{
    const guide={instructions:"",prompts:[{id:"1",text:"What happened?"}]};
    await act(async()=>root.render(<SurveyWorkspace title="Survey" guide={guide} workId={workId} projectId={projectId} payload={payload}/>));
    await click("Open survey workspace");
    expect(host.textContent).not.toContain("Link one anonymized observation");
    expect(fetcher).not.toHaveBeenCalled();
  });
  it("requires actual response, category, experiment and both confirmations; sends no raw answer",async()=>{
    fetcher.mockImplementation(async(_url:any,opts:any)=>opts?.method==="POST"?
      {ok:true,json:async()=>{const b=JSON.parse(opts.body);return {ok:true,workId,projectId,operationId:b.operationId,receipt:{operationId:b.operationId,experimentId,revision,active:true,observation:b.observation}};}}:
      {ok:true,json:async()=>({ok:true,workId,projectId,revision,receipt:null,experiments:[{id:experimentId,goal:"Learn"}]})});
    await render(0);expect(fetcher).not.toHaveBeenCalled();await click("Check experiment evidence link");
    await select("Experiment to link",experimentId);await select("Survey observation","workaround_observed");
    await act(async()=>checks()[0].click());await act(async()=>checks()[1].click());expect(button("Save confirmed observation").disabled).toBe(true);
    await render(1,2);expect(checks().every(c=>!c.checked)).toBe(true);
    await act(async()=>checks()[0].click());expect(button("Save confirmed observation").disabled).toBe(true);
    await act(async()=>checks()[1].click());await click("Save confirmed observation");
    const body=JSON.parse(fetcher.mock.calls.at(-1)![1].body);
    expect(body).toMatchObject({workId,projectId,experimentId,revision,confirmed:true,permissionConfirmed:true,observation:"workaround_observed"});
    expect(Object.keys(body).sort()).toEqual(["workId","projectId","experimentId","revision","operationId","correctsOperation","observation","confirmed","permissionConfirmed"].sort());
    expect(host.textContent).toContain("Anonymized founder-reported observation saved.");
  });
});
