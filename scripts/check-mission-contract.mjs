import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import { MissionAction, MissionView, Packet, MISSION_CAPABILITIES } from "../.contract-check/lib/work/missions/contract.ts";
import { samples, channels, scope, snapshot, exampleAction, previewTools } from "../components/work/mission-preview/model.ts";

assert.deepEqual(previewTools, MISSION_CAPABILITIES.first_customers.toolIds);
const projects = new Set(), people = new Set();
let count = 0, commands = 0;
for (const sample of samples) {
  for (const channel of Object.keys(channels)) {
    const request = scope(sample.audience, channel);
    for (const state of ["queued","running","ready_for_review","needs_input","reviewed","expired","canceled"]) {
      const view = snapshot(sample, request, 1, state);
      assert.deepEqual(MissionView.parse(view), view);
      count++;
      projects.add(view.project_id);
      if (view.artifact) {
        assert.deepEqual(Packet.parse(view.artifact), view.artifact);
        for (const row of view.artifact.candidates) people.add(row.id);
      }
      for (const action of ["start","cancel","review"]) {
        const create = () => exampleAction(view, action, randomUUID());
        if (action === "start" ? state === "queued" : action === "review" ? state === "ready_for_review" :
          ["queued","running","needs_input","ready_for_review"].includes(state)) {
          const payload = create();
          assert.deepEqual(MissionAction.parse(payload), payload);
          assert.equal(MissionAction.safeParse({...payload,action:"pause"}).success,false);
          assert.equal(MissionAction.safeParse({...payload,approved:true}).success,false);
          commands++;
        } else assert.throws(create);
      }
    }
  }
}
assert.equal(projects.size,2);
assert.equal(people.size,4);
console.log("PASS",count,"synthetic views,",commands,"valid command vectors, negative action checks and first-customer tool IDs against #269");
