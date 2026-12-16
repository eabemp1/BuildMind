# Opportunity Radar Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development or superpowers:executing-plans to implement this plan task-by-task.

**Goal:** Put actionable, eligible opportunities ahead of generic ones.
**Architecture:** Preserve current extraction, lifecycle and allowance interfaces while moving eligibility ahead of scoring. Add durable public catalog and isolated project feedback as separate migrations after baseline gates.
**Tech Stack:** Next.js, TypeScript, Vitest, Supabase.
**Spec:** docs/superpowers/specs/2026-12-16-opportunity-radar-design.md

### A. Deterministic relevance gate
- [ ] Record baseline by testing real `fitFor` against same-day expiry, explicit geographic restrictions, budget and unknown eligibility.
- [ ] Implement conservative gates in `fit.ts` and eligibility parsing in `eligibility.ts`, with earned actions only. New candidate model output must not paraphrase eligibility or cost as if sourced.
- [ ] Separate tracked manual items from new recommendations and keep project isolation before Today context in `store.ts`. Keep source uncertainty visible; do not auto-schedule an unverified discovery.
- [ ] Run Radar and full-suite regressions; publish exact controlled before/after counts.

### B. Public evidence catalog
- [ ] Add evidence records scoped to canonical opportunity and cycle, with authoritative publisher and official application URL, quote provenance, availability and review timestamp. Shared cache holds only public data.
- [ ] Add extensible stage/category adapters and bounded refresh; deterministic state for closed, rolling, future or unknown. Prove duplicate guards and safe expiry without provider calls.
- [ ] Compare multiple legitimate source adapters and measure real freshness/coverage with a capped staging sample before enabling.

### C. Founder context and feedback
- [ ] Read the authorized active project and explicit settings for industry, business model, milestone, maturity and budget. Derive only supported, coarse signals from that project's reflections and progress. Do not export private free text.
- [ ] Track per-project saves, dismissals with reasons, applications and outcomes. Verify project switches and re-ranking without overwriting manual entries.
- [ ] Verify protected signed-in scoped Radar and Today handoff, empty state, existing quotas and all production gates.
