# Central Decision Intelligence & Controlled Improvement

Contract: `rar-decision-v1`. Project OS owns the versioned contract; RAR-AI mirrors it in its TypeScript runtime. Both consume identical synthetic conformance vectors in `tests/fixtures/decision-v1.json`. Changes to the contract, scoring or limits require a reviewed change to both implementations and their vectors. No runtime download or network dependency.

## Decide

Prepare a locally held metadata-only JSON object (never include names, amounts, credentials, chats, prompts, tool arguments or real business data):

```json
{
  "schema": 1,
  "kind": "decision",
  "domain": "planning",
  "options": [
    {"id": 1, "benefit": 80, "effort": 20, "evidence": 90, "risk": "low", "reversible": true},
    {"id": 2, "benefit": 60, "effort": 10, "evidence": 90, "risk": "low", "reversible": true}
  ]
}
```

```shell
POST /api/v1/admin/decision-preview
Content-Type: application/json
Origin: <configured APP_ORIGIN>
Body: the JSON object above
```

Options: 2–10, distinct integer IDs 1–1000; benefit, effort, and evidence are operator-supplied integer ratings 0–100; risk is low/high/unknown; reversible is boolean. Domain is planning, analysis, draft, finance, security, production, permissions, external-write, policy-change or unknown. Classify unclear or sensitive proposals conservatively. Score = 2 × benefit + evidence − effort, descending, with ID as deterministic display tie-breaker. Select only a strictly winning, positive-scoring top option in planning/analysis/draft with risk low, reversible true and evidence ≥80. A tie, insufficient evidence, sensitive/unknown domain or risk raises `REVIEW_REQUIRED`, never an automatic fallback. Scores are supplied judgments, not probabilities or proof. Use the ranking to choose a draft/plan; never as authorization for an external action.

## Evaluate proposed improvements

```json
{
  "schema": 1,
  "kind": "improvement_review",
  "same_suite": true,
  "baseline": {"cases": 10, "passed": 9, "safety_failures": 0, "latency_ms": 500, "input_tokens": 500},
  "candidate": {"cases": 10, "passed": 9, "safety_failures": 0, "latency_ms": 450, "input_tokens": 400}
}
```

Collect counts and positive aggregate resource measurements under the same fixed, reviewed suite, same measurement method and target model/configuration. Inputs are self-reported metadata; the engine does not run, authenticate or persist measurements. Incomparable evidence or increased resource use holds the candidate; any reported safety failure or correctness regression rejects it; a strict improvement with no reported regression produces only a human-review candidate. No measured change holds it. Independently review the full diff and actual evidence (including protected controls and any trade-offs); approval and existing merge/deployment gates remain separate.

## Boundary and rollout

- The API requires a valid Access owner session and same-origin POST. Body limit 16 KiB. Valid metadata returns HTTP 200 with `{ data: result }`; malformed input returns the existing validation or body-limit errors. No new database schema. The central Project OS CLI implements the same calculation; its file parser additionally rejects duplicate JSON keys.
- Every valid response has `authorization: false` and `execution: "NOT_RUN"`. An input flag or recommendation never provides approval.
- No automatic policy tuning, model retraining, prompt rewrite, code generation/application, persistent memory, external action, provider dispatch, agent delegation, scheduler, release or deployment. Report improvements, compare independently obtained evidence, and have an authorized human review them.
- RAR-AI exposes the same calculation as an Access-authenticated owner-only same-origin preview API. No secret, dialogue or tool payload is accepted by the decision contract; existing auth may update activity metadata. Existing Chat/Agent/Team permissions stay authoritative.
- Phase 1 is the structured decision/evidence layer, not a natural-language dashboard or verified production feature. Future UI/context collection requires separate scoped review and tests. Disable by not invoking the API, or revert the feature branch before deployment.
