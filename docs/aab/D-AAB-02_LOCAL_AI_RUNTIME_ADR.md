# D-AAB-02 — Offline local AI runtime and hybrid AI router (ADR)

Date: 2026-12-14 (Asia/Dhaka) · Status: **Proposed. The owner approved writing the ADR, the architecture design and the AAB-005 PoC specification (2026-12-14). Runtime implementation, installs on the owner's PC, migrations and deployment are not approved.** · Related: [AAB_ROADMAP_MAPPING.md](AAB_ROADMAP_MAPPING.md) D-AAB-02, AAB-005/006/007 · PoC: [AAB-005_OFFLINE_AI_POC_SPEC.md](AAB-005_OFFLINE_AI_POC_SPEC.md)

This document does not change the six core documents. The locked decisions it touches (section 9) change only after the owner approves the integration step, following AAB-005 results (CLAUDE.md rule 4).

## 1. Context

What exists and stays:

- ADR01/ADR02: one private PWA on a Cloudflare Worker with D1 and Cloudflare Access. All inference goes through server-side adapters with official API keys. PRD N05 says the app "is not offline", and R05 says "no offline sends or private offline cache".
- ADR04/ADR06: the Windows Companion is a paired, per-user Node 24 process. It is outbound HTTPS only, has no inbound port, refuses to run as administrator, keeps its device credential in Windows Credential Manager and keeps a local SQLite journal (`node:sqlite`). It runs only typed, registered tools.
- ADR12/R42: the Router ladder is (1) RAR-AI code or a registered tool, (2) a free model allowed for the data class, (3) manual handoff, (4) paid. There is no runtime fallback. Data classes are P0–P3, with an egress record per call and no content in logs.
- T128a/T128b: the secret guard refuses API keys, tokens and private keys on the server, and the composer panel warns before sending.
- T105: an evaluation harness (`shared/router/evals.ts`, `shared/router/evalSets/`) with score, failure rate and p50/p95 latency.

What the blueprint asks for (phase 02 and 03): local inference on the owner's PC, chat that works without internet, and a router that can choose local or cloud by privacy, cost and availability.

## 2. Decision (proposed)

1. **Engine.** Ollama is the first local engine. It runs on the owner's Windows PC as the owner's own install. RAR-AI does not bundle, download or update it. Other engines (llama.cpp server, LM Studio) are possible later through the same adapter contract.
2. **One local client.** Only the Windows Companion talks to Ollama, and only at the fixed origin `http://127.0.0.1:11434` with redirects refused. The web app never calls `localhost`, and no browser page gets access to the engine.
3. **Local-only engine configuration** (verified on official pages, section 10):
   - bind to 127.0.0.1 (the default);
   - `OLLAMA_NO_CLOUD=1` and `disable_ollama_cloud` in `server.json`, so no `:cloud` model can run;
   - no `OLLAMA_ORIGINS` additions;
   - minimum version 0.17.1, because CVE-2026-7482 (an unauthenticated out-of-bounds read, CVSS 9.1) affects earlier versions;
   - the exact version is pinned at the AAB-005 run.

   The companion refuses to use the engine when any check fails (section 6).
4. **Four modes**, chosen by the owner per conversation or ticket. The server enforces them, and the client never relaxes them (section 3).
5. **Local-first ladder.** A new rung "1b local engine" sits between rung 1 and rung 2 of R42. It costs nothing, uses no free cloud quota and keeps the data on the PC. Cloud rungs stay available in Online and Hybrid modes. There is still no automatic fallback, in either direction.
6. **Offline persistence is local and encrypted.** Offline conversations live in the companion's own SQLite database in the user profile. They are not synced to D1 under this decision, because sync is D-AAB-03.
7. **The PoC comes first.** AAB-005 measures quality, speed and egress on the owner's real PC before any integration code (AAB-006/007). The integration work starts only after Release A's P0 gates are closed (RAR-P0-01…04) and the owner approves the results.

## 3. Modes

| Mode | Where the person types | Engines allowed | Needs internet | Stored where |
|---|---|---|---|---|
| Online (today) | PWA | cloud adapters via the Worker (ADR05/ADR10/ADR12) | yes | D1 |
| Hybrid | PWA | the Router picks per step: local engine (through the companion as a typed task step) or cloud, by the policy in section 4 | yes, and the companion must be online for local steps | D1 (task/ticket records) |
| Private | PWA | local engine only; every cloud adapter and manual handoff is refused by the egress gate | yes (to reach the Worker and the companion) | D1 holds the conversation, as today; the model call never leaves the PC |
| Offline | companion local chat on the PC | local engine only | no | companion SQLite (encrypted) |

Rules common to all modes:

- **No silent switching.** If the local engine is down in Hybrid or Private mode, the step becomes `needs_input` with the remaining allowed choices. It is never moved to the cloud. A cloud failure is never moved to local without the owner's choice either. Both follow R42.
- **The secret guard applies in every mode.** Block-tier secrets (keys, tokens, private keys) are refused even for the local engine in the PoC and the first integration, because a stored transcript can later be synced, exported or shown. Revisiting this needs its own decision.
- **Mode belongs to data, not to a device.** The mode is stored with the conversation or ticket. A member's data never enters the owner's local engine in Hybrid or Private mode unless the member has their own paired companion (ADR11 separation). Offline mode is owner-only in the PoC.

## 4. Privacy-first routing

Classification stays deterministic (ADR12): owner marks, workspace defaults and detectors. A model never lowers a class.

| Class | Online | Hybrid | Private | Offline |
|---|---|---|---|---|
| P0 public | cloud (free first) | local first, then free cloud only with the owner's choice | local | local |
| P1 personal (default) | cloud (free first) | local first; free cloud only with the owner's choice | local | local |
| P2 confidential business | approved endpoint only (ADR12) | **local only by default**; a cloud endpoint with a recorded retention policy only with a per-step owner confirmation | local | local |
| P3 secrets | blocked | blocked | blocked | blocked (see section 3) |

Hybrid and Private add a new egress-record channel, `local`. It records the class, engine, model digest, byte size and SHA-256, with no content. It is still recorded, so the owner can see that nothing left the PC.

**Zero unauthorized cloud egress** means:

- Prompts never go to Ollama's servers. The cloud flag is disabled, and any model whose name or `/api/show` details mark it as remote is refused.
- The only engine-side network use allowed is a model download that the owner starts by name. The companion records the model's digest, source and date.
- The automatic app update is turned off or observed. If it cannot be controlled, it is recorded as known egress with no prompt content, and AAB-005 measures it (section 5 of the PoC spec).
- The companion itself never sends local prompts or answers to the Worker in Offline mode.

## 5. Internet-independent identity, chat and persistence

- **Identity offline.** Cloudflare Access cannot be reached without internet, so Offline mode is limited to the PC where the owner is signed in to Windows with a normal account. The companion already refuses administrator. The local chat requires the companion's paired state and the Windows Credential Manager entry. Offline mode adds no new password, no remote unlock and no auth bypass for the PWA. The PWA keeps refusing to show cached private transcripts (R07).
- **Offline chat surface.**
  - **PoC:** a companion CLI chat (`companion chat --offline`), which opens no port.
  - **Later (decision D-AAB-02b):** a local web UI on a loopback port. It would need all of the following:
    - a random per-launch token;
    - Host and Origin checks against DNS rebinding;
    - strict CSP;
    - no CORS;
    - binding to 127.0.0.1 only.

    This breaks the current "no inbound port" rule of ADR04, so it is a separate owner decision with its own threat review.
- **Persistence.**
  - A separate SQLite file next to the companion journal, never the journal itself.
  - Message text is stored with AES-256-GCM under a random data key, and that key is kept in Windows Credential Manager, the same store as the device credential.
  - The size is bounded (50 conversations, 200 turns each, 48,000-character context, the same as the Chat limits).
  - Delete means a real delete followed by `VACUUM`.
  - No sync, export or cloud backup under this decision.
  - The PoC stores benchmark results only. Offline chat persistence is specified here but first built in AAB-006.

## 6. Hybrid router integration (AAB-007 shape, not built now)

- **Provider class `local`.** Registry entries carry:
  - `engine` (ollama);
  - `model` (tag and digest);
  - `device_id`;
  - capabilities (context size, tools: none);
  - the latest benchmark row;
  - `verified_at`.

  There are no keys, prices or retention fields, because nothing leaves the PC.
- **Dispatch.** A local step is a task step assigned to the owner's companion. It is the same claim and fenced lease used by ADR04, with a new registered tool `local_infer` under ADR06. Its arguments are the bounded prompt, the model digest and `max_tokens ≤ 2048`. It returns text and usage only. The shared ticket limits (8 model calls, 12 tool attempts, 15 minutes) count local calls exactly like cloud calls.
- **Companion checks before each call.** Each check fails closed:
  - `/api/version` meets the pinned minimum;
  - the engine is reachable only on loopback, and a non-loopback `OLLAMA_HOST` is refused;
  - the requested model's digest equals the registry digest;
  - the model is not remote or `:cloud`;
  - free RAM/VRAM is enough for the tier (section 7).
- **Availability.** The companion reports `local_engine: ready | busy | unavailable` in its heartbeat. The Router plans a local rung only when it is ready. The PWA shows it in the existing device view, so no new UI pattern is needed until AAB-007.
- **Not changed:**
  - Plain Chat Send stays single-model (R02/R32) and does not create a ticket.
  - Agent and Team stay free-only.
  - Paid confirmation and budget rules (ADR10/ADR12) do not change.

## 7. Hardware-aware model selection

The companion reads the hardware (no admin needed): total and free RAM, CPU cores, GPU name and VRAM (`nvidia-smi` if present, or Windows video-controller information), and free disk space on the model drive. From that it suggests a tier. The owner picks the model, and the companion never pulls one by itself.

| Tier | Hardware (guide) | Model size to try (quantized, Q4) | Expected use |
|---|---|---|---|
| L0 | < 16 GB RAM, no usable GPU | none, or ≤ 3B for tests only | not supported for daily use |
| L1 | 16 GB RAM, CPU only | 3–4B | short private notes, classification |
| L2 | GPU with 8 GB VRAM, 16–32 GB RAM | 7–9B | private chat, summaries |
| L3 | GPU with 12–16 GB VRAM | 12–14B | business P2 drafting |
| L4 | GPU with ≥ 24 GB VRAM | 20–32B | closest to cloud quality |

The size bands are assumptions to be measured in AAB-005, not facts. Candidate model families are named only in the PoC spec and are verified on their official pages (license, Bangla support, size) at run time (rule 17).

## 8. Alternatives considered

| Option | Why not now |
|---|---|
| Browser-only inference (WebGPU in the PWA) | Large downloads per device, weak on the owner's phones, and private data would sit in browser storage. Possible later for P0. |
| Local engine reached directly by the PWA | Needs CORS or a loopback port open to web pages and breaks the "no inbound port" rule. The companion path keeps one audited client. |
| Run Ollama on a cloud VM | Not offline, costs money, and the data leaves the PC. |
| Bundle the engine inside the companion | Adds a large native dependency and an update channel to RAR-AI. The owner's own install keeps the boundary clean. |

## 9. Locked decisions affected (change only after approval of the integration step)

| Decision | Current text | Proposed change |
|---|---|---|
| PRD N05 | "app is not offline" | Offline chat on the companion PC only; the PWA is still not offline |
| PRD R05 | no offline sends or private offline cache | Offline transcripts encrypted in the companion store, not in the browser |
| ADR01 | cloud-only inference | Add a local engine on a paired PC, reached only through the companion |
| ADR02 | Worker holds the provider key; browser never sends history | Unchanged for cloud; local steps carry bounded context to the companion over the existing device channel |
| ADR04 | companion runs bounded tool steps, no inbound port | Add the `local_infer` tool; the loopback UI stays a separate decision (D-AAB-02b) |
| ADR05/ADR12 | provider registry and R42 ladder | Add the `local` provider class and rung 1b; egress channel `local` |

When approved, the six documents and the roadmap are updated together (rule 17), with new Txxx IDs added in 06_Plan.md. Existing Txxx IDs and the AAB mapping are not renumbered.

## 10. Evidence (official pages read 2026-12-14)

- Defaults and settings: bind 127.0.0.1:11434 (`OLLAMA_HOST`), cloud off via `OLLAMA_NO_CLOUD=1` or `disable_ollama_cloud` in `~/.ollama/server.json`, models in `C:\Users\%username%\.ollama\models` (`OLLAMA_MODELS`), 4096-token default context, 5-minute keep-alive. Source: https://docs.ollama.com/faq
- Windows: Windows 10 22H2 or newer; NVIDIA driver 551.61 or newer; AMD through ROCm v7 or Vulkan; no admin install in the home folder; logs in `%LOCALAPPDATA%\Ollama`; the app runs in the background with a tray icon. Source: https://docs.ollama.com/windows
- Cloud models run on Ollama's servers and are selected with the `:cloud` suffix. Source: https://docs.ollama.com/cloud
- CVE-2026-7482: unauthenticated out-of-bounds read through `/api/create` and `/api/push` on exposed servers, fixed in 0.17.1, disclosed 2026-05-10. Source: https://thehackernews.com/2026/05/ollama-out-of-bounds-read-vulnerability.html
- Releases: v0.40.x was current in October 2026 (https://github.com/ollama/ollama/releases). The exact version is re-read and pinned at the AAB-005 run.
- Assumptions (not verified):
  - whether `/api/show` marks remote models in a stable field;
  - whether the Windows app's auto-update can be turned off;
  - real tokens per second on the owner's PC.

  AAB-005 settles each one.

## 11. Risks

| Risk | Mitigation | Residual |
|---|---|---|
| Ollama API has no authentication | Loopback only, refuse non-loopback, minimum version, companion is the only client | Any local process run by the same Windows user can call it (same trust boundary as the user's files) |
| Weak Bangla quality from small models | AAB-005 Bangla eval set; local only where the score passes | Some tasks stay cloud-only |
| Cloud features re-enabled by an update | The companion checks the setting and the version before every call | A check gap between calls |
| Disk and RAM pressure on the PC | Tier check before load, keep-alive limit, one model at a time | Slower PC while a model is loaded |
| Owner confusion about where data goes | Mode chip and egress `local` records | — |
