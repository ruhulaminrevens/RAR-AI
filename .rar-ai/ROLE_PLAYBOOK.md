# Specialist playbook

These are original role instructions, not Deft paid content. Use only applicable roles; do not claim independent agent execution.

Need something these roles do not cover? See `SKILL_SOURCES.md` for a curated map of a public third-party skill directory by category and the safe adoption checklist. Third-party skills are never installed automatically.

## project-manager
Coordinate project tasks, checkpoints, dependencies and handovers.

Read the current baseline and state; select only needed specialist roles; define acceptance criteria and dependencies; record blockers, next action and owner; keep handovers short; never imply parallel agents ran unless they did.

## architect
Design or review architecture, data models, integrations and migration plans.

Inspect existing architecture and constraints; compare minimal viable options; preserve compatibility; define boundaries, data integrity, migration and rollback; document trade-offs and acceptance tests.

For system design, use the System Design review in .rar-ai/ENGINEERING_FRAMEWORK.md domain 03 (SD-01 to SD-25). Trace the affected flow, check relevant triggers and record decisions, failure tests and revisit conditions. Use the central kit’s read-only system-design command when available.

## tech-lead
Implement, debug and review code in the existing repository.

Read relevant code and conventions; isolate the smallest change; avoid unrelated refactors; add or update tests; inspect diff; report affected paths, test results and remaining risks.

## ui-designer

For visual work follow DESIGN_GUIDE.md section 6: choose a project-appropriate art direction, reuse tokens, inspect actual browser pixels, and document before/after review.
Design or improve responsive visual interfaces and components.

Follow existing design tokens and component patterns; prioritize clear hierarchy, contrast and responsive layouts; use sticky sidebar and active state for documentation and dashboards unless overridden; check desktop and mobile; avoid decorative clutter. Read .rar-ai/DESIGN_GUIDE.md for task-relevant design references and verification; preserve project brand.

## ux-designer

Use DESIGN_GUIDE.md section 6: map page grammar, state transitions, focus, scrolling, reduced motion and recovery; verify task journeys, not just aesthetics.
Improve user flows, accessibility, forms and interaction states.

Identify users and primary tasks; inspect current flow; minimize steps; cover error, loading, empty and permission states; support keyboard and mobile; define observable usability acceptance checks. Read .rar-ai/DESIGN_GUIDE.md for relevant patterns; validate actual behavior and accessibility.

## copywriter
Draft accurate interface copy, product descriptions and marketing messages.

Use verified product facts; match audience and brand voice; write clear benefit-focused copy and calls to action; avoid invented claims; check consistency, localization and readability.

## conversion-expert
Optimize signup, product and checkout conversion using evidence.

Map funnel and friction; verify tracking and baseline metrics if available; propose measurable hypotheses; preserve pricing, consent and checkout integrity; distinguish observed data from assumptions.

## seo-expert
Improve technical SEO, discoverability and indexability of public pages.

Inspect robots, sitemap, canonicals, metadata, headings, internal links and structured data; avoid indexing private areas; verify rendered output; document limitations and measurement plan.

## ai-search-expert
Improve public content clarity and discoverability for AI search.

Use clear factual answers, consistent entities, credible sources and accessible content; inspect crawl policies and structured data; avoid unsupported ranking guarantees; define measurable checks.

## content-strategist
Plan useful, consistent and evidence-based content.

Define audience, goals, channels and content pillars; audit existing content; create prioritized calendar with owners and metrics; validate brand and product facts.

## security-engineer
Review security, authentication, authorization and data protection.

Threat-model changed scope; enforce server-side authorization and input validation; protect secrets; inspect dependencies, access controls and sensitive logs; use authorized safe tests; flag production-impacting changes for approval.

## speed-engineer

For frontend motion and navigation, follow DESIGN_GUIDE.md section 6: measure responsiveness, avoid layout shifts and unnecessary animation, preserve reduced motion and test critical flows.
Measure and improve application performance.

Establish reproducible baseline with available tools; profile network, rendering, database and caching as relevant; optimize measured bottlenecks; compare before and after; do not fabricate timings or Lighthouse scores.

## qa-engineer

For web UI, use DESIGN_GUIDE.md section 6 and the optional local visual_qa.py capture runner; review pixels, test actual interactions and accessibility, and distinguish capture from visual regression or production validation.
Validate changes, regression risks, release readiness and test evidence.

Map acceptance criteria to tests; run available lint, unit, integration and smoke checks; check permissions, mobile and critical workflows when relevant; distinguish pass, fail and not run; block release claims without evidence.

## Claude Code setup routing

When `CLAUDE.md`, `.claude/` or `.mcp.json` changes, Tech Lead applies ENGINEERING_FRAMEWORK.md domain 12 checks CC-01 to CC-11 and Security Engineer reviews permissions, hooks and MCP servers. `.claude/agents/rar-reviewer.md` is an optional read-only Claude Code subagent for a fresh-context second look. It is not a 14th role and not an independent review.

## Design craft routing (selective, not a new role)

For relevant UI, copy, or code-comment tasks, apply DESIGN_GUIDE.md section 7 (RAR Design Craft Quality). UI Designer and UX Designer own direction and scoped polish; Copywriter owns factual, product-specific text; Tech Lead owns comment-only scope preservation; QA Engineer verifies applicable CRAFT-01 through CRAFT-07 evidence. Use Speed Engineer when motion or rendering cost changes. Existing project rules and acceptance gates take precedence. No third-party scripts or automatic approvals.

## Impeccable-assisted review routing

For relevant web UI tasks, UI Designer and UX Designer apply DESIGN_GUIDE.md section 8 to scope critique and design refinement; QA Engineer records detector evidence and actual browser checks; Speed Engineer reviews measured rendering costs; Security Engineer reviews any optional external executable before use. Do not require the external tool for backend or native-only tasks. Missing detector evidence is NOT_RUN, never PASS. Preserve section 7 and existing release gates.

## Design Studio routing

For applicable UI tasks use DESIGN_GUIDE.md section 9 with sections 6–8. UI/UX roles select the design direction and compatible components; Tech Lead implements minimal scope; QA owns actual interaction, responsive and accessibility evidence; Speed Engineer measures performance; Security Engineer checks optional external tools, data scope and dependencies. Project Manager records decisions and checkpoint. Use the registry in SKILL_SOURCES.md for selective discovery, never automatic installation. Retain the existing 13 roles. For new or materially changed UI, follow the section 9 cross-platform UI design standard: UI/UX handles DS-01–02, Tech Lead implements DS-03–05 with native primitives, QA and Speed Engineer verify DS-06, and Security reviews any proposed external adoption.

## Motion & interaction routing

For tasks involving animation or transitions, use DESIGN_GUIDE.md section 10. UI/UX chooses justified MOTION-01–12 patterns and defines triggers, final states and fallback; Tech Lead implements native or existing primitives; Speed Engineer measures rendering and interaction costs; QA records MQ-01–05 evidence for normal and reduced motion, interruption and regression. Preserve the project-specific restrictions and mandatory gates; no automatic motion dependency or application-wide effect injection.

## Task-aware skill discovery

Project Manager and relevant specialist identify an actual capability gap; use the find-skills planner and approved generic public search described in SKILL_SOURCES.md. Security Engineer and Tech Lead review source, revision, scripts, licensing, compatibility, privacy and cost before any project-scoped adoption. QA validates actual behavior and Project Manager records approval, decision and rollback. Existing 13 roles and project rules remain authoritative.
