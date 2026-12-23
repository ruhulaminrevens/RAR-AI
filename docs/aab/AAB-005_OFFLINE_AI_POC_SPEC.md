# AAB-005 — Offline local AI proof of concept (specification)

Date: 2026-12-14 (Asia/Dhaka) · Status: **Harness code written 2026-12-24 on the owner's "Build here" (`scripts/local-ai-poc.mjs`, `scripts/lib/local-ai-poc.mjs`, `tests/unit/local-ai-poc.test.ts`). Not run on the owner's PC yet; the run still needs the start conditions in section 2.** · Decision: [D-AAB-02_LOCAL_AI_RUNTIME_ADR.md](D-AAB-02_LOCAL_AI_RUNTIME_ADR.md)

## 1. Question the PoC answers

Can the owner's own Windows PC run a local model that is good enough, fast enough and private enough to justify AAB-006 (local runtime integration) and the local rung in AAB-007 (hybrid router)?

The PoC produces numbers and a go/no-go recommendation. It does not produce a product feature.

## 2. Start conditions

All of these must hold before the PoC runs:

1. Release A P0 gates are closed (RAR-P0-01…04 in 06_Plan.md "Milestone A-release"), or the owner explicitly allows the PoC to run earlier. The PoC changes nothing in the app, so it does not block or risk Release A.
2. The owner approves the PoC harness code (section 6) and the Ollama install on their PC. The install is the owner's own step; RAR-AI and Claude do not install it.
3. A free disk area of at least 40 GB for models on the chosen drive.

## 3. Scope

**In scope**
- Hardware probe and tier suggestion (ADR section 7).
- Engine check: version, loopback bind, cloud disabled, no extra origins.
- 2–4 models, chosen by tier, each run on the T105 evaluation sets: `bangla_general` v1 (20 items) and `technical` v1 (20 items), all synthetic.
- Speed, memory and stability measurements.
- An egress check during the runs.
- A CLI offline chat smoke (type, answer, exit), with no storage beyond the result file.

**Out of scope**
- Any change to the Worker, D1, migrations, PWA or deployed companion behaviour.
- A local web UI (D-AAB-02b), offline transcript storage, sync (D-AAB-03), the `local_infer` tool and Router changes (AAB-006/007).
- Real conversations, customer data, business files or anything above P1. Inputs are the synthetic eval sets only.
- Paid models, `:cloud` models and any cloud fallback.

## 4. Candidate models (verify before the run)

These were read from the Ollama library page on 2026-12-14. Before the run, each one is re-checked for its license, its Bangla/multilingual claim on the model's own official page, its exact tag and its digest (rule 17).

| Tier | Candidates (local tags, Q4 default) |
|---|---|
| L1 (16 GB RAM, CPU) | `qwen3:4b`, `gemma3:4b`, `llama3.2:3b` |
| L2 (8 GB VRAM) | `qwen3:8b`, `llama3.1:8b`, `qwen3.5:9b` |
| L3 (12–16 GB VRAM) | `gemma3:12b`, `qwen3:14b`, `phi4:14b` |
| L4 (≥ 24 GB VRAM) | `gemma3:27b`, `qwen3:32b`, `gpt-oss:20b` |

Several families also publish `:cloud` variants (marked "cloud" on the library page). Those are never pulled or used. The harness refuses any tag containing `cloud`.

Pick at most 2 models for the detected tier plus 1 model from the tier below, as a speed baseline.

## 5. Measurements

The engine's own response fields are the source: `load_duration`, `prompt_eval_count`, `prompt_eval_duration`, `eval_count` and `eval_duration` on `/api/chat` with `stream: false`. Each eval item runs 3 times after one unrecorded warm-up.

| Metric | How | Pass line for "usable" (proposed) |
|---|---|---|
| Bangla quality | T105 `scoreAnswer` on `bangla_general` v1 | ≥ 70 % of the best free cloud model's score from the latest T105 record, or ≥ 0.6 absolute if no record exists |
| Technical quality | T105 `scoreAnswer` on `technical` v1 | same rule |
| Generation speed | `eval_count / eval_duration` | ≥ 8 tokens/s (L1 ≥ 5) |
| Time to first token | streaming run of 5 items, first chunk time | p95 ≤ 4 s after warm load |
| Cold load | `load_duration` on first call | ≤ 60 s |
| Memory | peak working set of `ollama*` processes (PowerShell `Get-Process`), and VRAM via `nvidia-smi` if present | leaves ≥ 4 GB RAM free |
| Stability | errors and timeouts over all runs | 0 crashes; ≤ 1 timeout per 60 calls |
| p50/p95 latency | T105 `summarize` | recorded, no line |

The quality lines are owner-adjustable. The PoC reports raw numbers, so the owner can judge.

## 6. Harness

- A single script, `scripts/local-ai-poc.mjs`. It uses Node 24 with no new dependency: `fetch`, `node:os` and `child_process` only for `nvidia-smi` and `Get-Process`. It reuses `shared/router/evals.ts` and the existing eval sets through a local dispatcher.
- It talks only to `http://127.0.0.1:11434`, refuses redirects, and refuses to start when any of these holds:
  - `OLLAMA_HOST` is not loopback;
  - `/api/version` is below the pinned minimum (≥ 0.17.1);
  - the cloud setting is not disabled;
  - a requested tag contains `cloud`.
- It writes one result file, `poc-results-<date>.json`, outside the repository (the same rule as the backup scripts). The file holds metrics, model tags and digests, hardware tier and versions only. It contains no prompts or answers beyond the synthetic eval item IDs and scores.
- It is unit-tested in CI with a mocked engine. CI never runs a model.
- It is not added to the companion bundle. It is a one-off measurement tool.

### 6a. Additions from the uai review (2026-12-24)

The owner asked to review the open-source "uai" (all-uncensored-ai) local-model installer for RAR-AI. Its uncensored ("heretic"/abliterated) models are not used: RAR-AI's bots talk to customers and staff, and refusal-removed builds score lower on knowledge (NatInt) than the originals. Its `curl | bash` installer, weekly automatic model refresh and public tunnel ("grokbot") are not used either. Four ideas are adopted in the harness:

1. **Fit budget** (`fitBudget`, `planContext`): a GPU gives its memory less what the desktop keeps (1 GiB on Windows, 0.5 GiB elsewhere); Apple Silicon 75 % of RAM; no GPU 60 % of RAM. A model fits when its file, 1 GiB of compute buffers and the context memory for 8K tokens fit, and a model not yet downloaded also needs its size plus 5 GiB of free disk. `list` shows every downloaded model with its verdict; `fit <tag> --size-gb N` checks one before the owner pulls it. The harness never pulls a model.
2. **Context size**: Ollama's default context is 4,096 tokens (ADR section 10), shorter than the Chat limit of 48,000 characters. The harness sends `options.num_ctx` with each call: the largest of 32K, 16K and 8K whose context memory (layers × KV heads × key+value size × 2 bytes, read from `/api/show`) leaves 1.5 GiB free. It never creates or changes a model in the engine. Output stays at `num_predict` 2,048 (ADR section 6).
3. **Ranked list**: models are ranked by the section 5 pass lines passed, then the T105 Bangla score, technical score and speed, not by a "freedom" leaderboard. The recommendation (a, b or c in section 9) is read from the top row.
4. **Compare**: `compare --models a,b [--set …]` runs one set on both models and prints pass/fail and latency per item id. Answers are scored and dropped; nothing is written.

A set's score in the result file is the weakest of its three runs, so a lucky run does not lift a model. The memory line uses free RAM after the model's runs; peak engine memory and the egress check are measured on Windows only (section 7), and the result says "not measured" elsewhere.

## 7. Egress check

During the full run on the owner's PC:

1. Before: record the engine settings (`OLLAMA_HOST`, `OLLAMA_NO_CLOUD`, `server.json`, `OLLAMA_ORIGINS`) and the app's auto-update setting.
2. Model pulls happen first and separately. Their traffic is expected and recorded with tag, digest and size.
3. Measurement window: every 10 s, record PowerShell `Get-NetTCPConnection -OwningProcess <ollama pids>` and keep the remote addresses that are not loopback.
4. Pass: there is no non-loopback connection from any `ollama*` process during the window. Any connection found is reported with its address and time, and the PoC fails privacy until it is explained.
5. Repeat once with the network adapter disabled (true offline). Every eval run must still complete.

## 8. Steps on the owner's PC (for the runbook, after approval)

1. The owner installs Ollama (no admin, home folder) and sets `OLLAMA_NO_CLOUD=1` and `disable_ollama_cloud`. The owner does not sign in to an Ollama account.
2. `node scripts/local-ai-poc.mjs probe` prints the hardware and the suggested tier.
3. The owner pulls the chosen models: `ollama pull <tag>`.
4. `node scripts/local-ai-poc.mjs run --models <tags>` runs the eval, speed and egress checks (about 30–90 minutes depending on tier).
5. `node scripts/local-ai-poc.mjs chat --model <tag>` is the offline CLI smoke: three Bangla questions with the network off.
6. The owner shares the result JSON in the thread. It holds no private data.
7. Optional rollback: uninstall Ollama and delete `%HOMEPATH%\.ollama`.

## 9. Output and decision

The PoC report (written by Claude from the result file) covers:

- tier;
- per-model tables;
- pass/fail per line;
- egress findings;
- a recommendation, one of:
  - **(a)** proceed to AAB-006 with model X for classes P0–P2 in Private and Hybrid;
  - **(b)** local only for narrow tasks (classification, short notes);
  - **(c)** stop, because local quality or speed is not enough on this PC.

Each recommendation names the documents and new Txxx tasks that the integration would need (ADR section 9). The owner's decision is recorded in docs/APPROVAL_REGISTER.md.

## 10. Risks

| Risk | Handling |
|---|---|
| The PC is L0/L1 and quality is poor | Recommendation (b) or (c); no further spend of effort |
| An auto-update changes the version mid-run | The harness records the version at start and end; if it changed, rerun |
| Antivirus or the firewall blocks Ollama | The owner allows only loopback; the run stops if the engine is not reachable |
| The owner pastes real data into the CLI smoke | The smoke stores nothing; the guidance says synthetic only |
