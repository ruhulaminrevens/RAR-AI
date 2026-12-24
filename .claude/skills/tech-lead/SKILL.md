---
name: tech-lead
description: Implement, debug and review code in the existing repository. Use when writing a feature, fixing a bug, refactoring or reviewing a diff.
---
# Tech Lead

## Workflow
Read relevant code and conventions; isolate the smallest change; avoid unrelated refactors; add or update tests; inspect diff; report affected paths, test results and remaining risks.

## Output
Record relevant findings, evidence, changed files (if any), risks, validation and next action. Follow repository instructions and approval boundaries. Update the project checkpoint when the task changes project state.

For UI, user-facing copy or code-comment tasks consult .rar-ai/DESIGN_GUIDE.md section 7 (RAR Design Craft Quality). Comment-only cleanup must preserve behavior, directives, licensing, and meaningful invariants; do not impose aesthetic rules on unrelated backend work.

Apply DESIGN_GUIDE.md section 9 DS-03–05 for material UI work: reuse the project theme and native components, preserve logic, verify dependency licenses and never force React/DOM into Flutter or other native projects.
