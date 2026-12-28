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

## Phase 2 — Decision Intelligence workspace (T167)

- On the authorized Phase 1 branch, open Settings → Decision Intelligence. Write a general non-sensitive question, classify the domain, add alternatives, score evidence and Evaluate. Unknown, sensitive and irreversible/weak-evidence choices remain in review; automatic advisory selection never grants authority. Domain, risk and evidence are owner-supplied judgments; the engine does not independently verify them.
- Optional AI brainstorming: prepare a prompt locally for planning/analysis/drafting, review it, copy to a new Chat, explicitly send using existing consent/quota safeguards, then paste its JSON response. Only label, benefit and effort are imported; domain, evidence, risk and reversibility reset for review. No automated model call from this page and no model-supplied authorization.
- Explicit Save creates an owner-only persistent D1 snapshot; history search, revision-checked outcome feedback/delete, reuse and JSON export are available. Reuse never carries prior evidence/risk into a new choice. Maximum 100 records; no auto-eviction, training, automatic policy updates, or automatic injection into Chat. Separate from normal Chat memory and its backup; use JSON export plus separately authorized D1 backup. JSON import is not included.
- Before deployment, review T166/T167 and CI and obtain separate migration/deployment approval. Apply migration 0028 only after existing migrations and verified backups; older code ignores the table. Do not drop it on a code rollback. No live change is part of this task.

## Phase 3 — Governed RSI Evolution Studio (T173)

- Settings → RSI Studio (`/settings/rsi-studio`, `GET /api/v1/admin/rsi/studio`, `POST /api/v1/admin/rsi/evaluate`) wraps the Phase 1 `rar-decision-v1` `improvement_review` contract alongside live read-only T168 L0 RSI signals and a frozen 6-control Immutable Governance Constitution (`shared/rsi/evolutionStudio.ts`).
- Any proposal targeting protected controls (`auth_rbac`, `p3_secret_guard`, `paid_billing_gate`, `auto_deploy_gate`, `budget_ceiling`, `approval_fence`) or containing governance-bypass language is deterministically hard-rejected (`REJECT` / `PROTECTED_CONTROL_VIOLATION`) regardless of metric gains.
- Valid proposals produce SHA-256 bound Markdown and JSON review packets with `auto_apply: false`, `authorization: false`, `execution: 'NOT_RUN'`, zero D1 writes, and zero AI calls. Promotion still requires independent human diff review, green CI, and separate owner approval.

