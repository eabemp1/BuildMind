# Interactive Workspaces (Sites-inspired product direction)

The value of [ChatGPT Sites](https://help.openai.com/en/articles/20001339-creating-and-using-chatgpt-sites) is that a draft can become an interactive tool, not just a text answer. BuildMind should adopt that principle for founder execution, not reproduce a general website builder.

BuildMind already has a Work catalogue, saved Work library, prepared tasks, visual tools, and a designed landing-page publishing flow. The product opportunity is to give a recommended action a purpose-built tool that helps the founder run it and record what happened. The artifact should live with its source Work item and the founder's project; it should not create a second dashboard, task list, storage system, or decision engine.

## Pilot: an internal survey workspace

1. Open Work → Check it's wanted → Short survey. Enter what the founder needs to learn and the intended audience, then generate the existing survey draft.
2. Open its Survey workspace and conduct a real conversation. The existing explicit Questions section supplies plain-text prompts. Other guidance stays as guidance, never as a response field. A body-only older draft is shown as one complete prompt rather than guessing how to split it.
3. Type actual responses. The counter counts answered prompts, not interviewees, signups, validation, or completed goals. No survey is sent or published.
4. Copy or download the founder-recorded notes. Review the text, omit sensitive personal details, and take the relevant observations into Reflect for this Work item's project. Reflect already accepts text logs. This step remains manual; generated prompts and empty responses are not evidence.
5. The existing reflection and evidence loop, with its own validation and permissions, retains responsibility for future decisions. Clearing the workspace, leaving the screen, refreshing or changing questions clears unsaved responses. Opening a different saved item or project never reuses those answers.

This pilot has no new API, persistence, generated executable code, sharing, hosting, database migration, external calls, or model usage beyond the existing Work generation. It deliberately does not modify Work outcome lineage, which already has a gated account pilot. Existing status, notes, and Today/Reflect behavior are unchanged.

## Next stage-specific possibilities (not implemented)

| Stage | Tool that makes the next action usable | What the founder could then record |
| --- | --- | --- |
| Idea | Problem interview guide | Actual current behavior or recurring pain |
| Validation | Survey workspace (this pilot); later a scoped experiment tracker | Observed response and predeclared success criterion |
| Launch | Existing designed landing-page editor; later signup test checklist | Visits and confirmed signup results |
| Growth | Outreach experiment and conversion tracker | Real attempts, replies, signups and acquisition source |
| Revenue | Pricing conversation or conversion worksheet | Confirmed willingness to pay or actual receipts |

Start with the existing artifact catalogue and a small, typed set of trusted UI templates. When the survey pilot proves useful, add storage only via the existing project-scoped Work/outcome APIs and explicit confirmation: give each session immutable Work/project identity, version the underlying draft, verify ownership server-side, and retain the distinction between founder reports and verified evidence. Do not permit arbitrary generated HTML/JavaScript, a public form, a new hosting or sharing surface, or automatic data ingestion without a separate product/security review. Avoid any deployment while production availability is unresolved.

Success criteria: a founder can move from a survey draft to a usable, legible conversation tool and obtain a reviewable log for their existing reflection flow. Measure pilot completion, export use and whether founders choose to record meaningful evidence (with privacy-respecting aggregate instrumentation only after review), rather than count checkboxes or exports as validated customer traction.

## Optional saved observation link (default off)

The session-only answers are unchanged. The separate observation-link pilot
lets the founder explicitly save one fixed, anonymized observation category
per real saved survey draft to a selected same-project running experiment.
It validates the owner, live project, exact saved Work payload revision and
both explicit confirmation and permission. No quotes, participant labels,
raw responses or contact details enter the API. An observation is a
founder report, not independently verified demand, completed interviews,
signups, payment or task completion. The atomic receipt retains provenance,
deduplicates retry operations, permits correction and withdrawal, and does
not revive evidence removed from the ordinary experiment evidence list.
Receipt metadata is included in owner export. This feature is off by default:
the Work page renders the link only after server-side eligibility, and it needs WORK_SURVEY_EVIDENCE=1 and the existing Work outcome allowlist,
plus the reviewed migration. No public survey, sharing surface, actual
outbound action, AI call, hosting, or payment change is added.
