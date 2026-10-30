<div align="center">

# 🤖 RAR-AI

### আপনার নিজের Personal AI — Chat · Personal Agent · Team Workflow

Phone, laptop বা PC থেকে command দিন — AI কাজ করবে, progress জানাবে, শেষে প্রমাণসহ report দেবে।

![Status](https://img.shields.io/badge/status-implementation%20in%20progress-1f6feb)
![Progress](https://img.shields.io/badge/tasks-5%20of%2075%20done-2ea043)
![Policy](https://img.shields.io/badge/AI%20models-free%20only-8250df)
![Deploy](https://img.shields.io/badge/deploy-not%20yet-lightgrey)

</div>

> [!IMPORTANT]
> **বর্তমান অবস্থা (৩১ অক্টোবর ২০২৬):** **T00–T04 ও T00b সম্পন্ন**, GitHub CI সবুজ ✅।
> প্রথম **staging deploy** হয়েছে এবং Cloudflare Access দিয়ে owner login সফল। T05-এর শেষ কয়েকটি যাচাই চলছে।
> App এখনো **production-ready নয়**; production deploy-এর জন্য আলাদা অনুমতি লাগবে।

---

## ✨ RAR-AI কী?

RAR-AI একজন মাত্র owner-এর জন্য একটি private AI workspace। এখানে তিনটি আলাদা mode আছে:

| Mode | কী করবে |
|---|---|
| 💬 **Chat** | Free AI model দিয়ে বাংলা/English কথোপকথন, streaming reply, সব device-এ একই history, settings ও JSON backup। Chat message কখনো নিজে থেকে কোনো device চালাবে না। |
| 🧑‍💻 **Personal Agent** | Command দিন → paired PC/workspace বেছে নিন → AI অনুমোদিত কাজ করবে → ফলাফল যাচাই করবে → timeline ও final report দেবে। |
| 👥 **Team Workflow** | একটি goal দিন; **Planner → Worker → Reviewer → Reporter** ধাপে ধাপে কাজ ভাগ করে একটি প্রমাণভিত্তিক report দেবে। |

**শুরুতে Agent যা পারবে:** অনুমোদিত folder-এর text file দেখা/পড়া, নতুন Markdown/text report তৈরি করা, এবং অনুমোদিত public website থেকে research।

**যা পারবে না (ইচ্ছাকৃতভাবে):** unrestricted shell, existing file overwrite/delete, payment, email/message পাঠানো, password/credential পড়া, personal browser profile ব্যবহার। "সব app-এ সব কাজ করবে" — এমন কোনো দাবি করা হয় না।

---

## 📱 Device ও Milestone

| Milestone | Scope |
|---|---|
| **A — Chat** | Windows Chrome/Edge ও Android Chrome-এ install করা যায় এমন PWA; একজন private owner। |
| **B — Personal Agent** | প্রতিটি PC/laptop-এ Windows companion; phone/laptop/PC থেকে task দেওয়া, দেখা, cancel করা ও report পড়া। |
| **B extension — Team Workflow** | একই companion-এ ধাপে ধাপে role stage; free-model/tool/time budget সবাই মিলে ভাগ করে। |
| **C — ভবিষ্যৎ** | Native Android execution, নির্দিষ্ট connector ও notification — আলাদা design ও অনুমতির পর। |

> [!NOTE]
> Phone থেকে PC চালানো যাবে **শুধু তখনই** যখন PC-তে companion চালু ও connected থাকবে। PC বন্ধ থাকলে task "waiting" দেখাবে — কখনো ভুয়া "completed" দেখাবে না। Remote wake/unlock বা নিশ্চিত background notification-এর প্রতিশ্রুতি নেই।

---

## ✅ এখন পর্যন্ত যা হয়েছে

| Task | কাজ | ফলাফল |
|---|---|---|
| **T00** | Version, D1, OpenRouter ও Cloudflare Access — official source থেকে যাচাই | ✅ [Gate register](docs/04_TRD.md#t00-verification-gate-register-2026-10-30-asiadhaka) |
| **T01** | Runtime foundation — React 19 + Vite 8 PWA shell, একটি same-origin Cloudflare Worker | ✅ build ও `wrangler dev` probe পাস |
| **T02** | Lint, Prettier, unit + integration test, secret scan, GitHub Actions CI | ✅ CI সবুজ (Node 26.13.0) |
| **T03** | D1 database — migration 0001–0005, transaction ও lease primitive | ✅ ১৫টি schema test পাস |
| **T04** | Login security — Cloudflare Access JWT যাচাই, owner provisioning | ✅ ১৩টি auth test পাস |
| **T00b** | Owner-এর Cloudflare account — Zero Trust Free ($0), Access application, D1 database | ✅ কোনো কিছু কেনা হয়নি |

**মোট test:** unit 3/3 · integration 31/31 · GitHub CI-এর সব step সবুজ।
বিস্তারিত command, তারিখ ও commit: [docs/06_Plan.md](docs/06_Plan.md)।

### 🔍 Research থেকে গুরুত্বপূর্ণ সিদ্ধান্ত

- **TypeScript 6.0.3** নেওয়া হয়েছে — TS 7 এখনো typescript-eslint support করে না।
- Cloudflare-এর পুরনো test package deprecated, তাই **`@cloudflare/vitest-plugin`** ব্যবহার করা হয়েছে।
- **Cloudflare Zero Trust Free = $0** (৫০ user পর্যন্ত); আগস্ট ২০২৬ থেকে workers.dev-ও Access দিয়ে রক্ষা করা যায় — domain কিনতে হবে না বলে আশা করা যায়।
- Static Assets-যুক্ত Worker-এ `ctx.access` আসে না — তাই নিজস্ব JWT check রাখার সিদ্ধান্তই সঠিক।
- **D1 Free:** প্রতি query-তে সর্বোচ্চ ১০০ parameter, ৭ দিনের Time Travel backup; `sqlite_version()` নিষিদ্ধ।
- **OpenRouter free model:** প্রতি মিনিটে ২০, প্রতিদিন ৫০ request — app-এর নিজস্ব limit ৪৫/দিন।

---

## ⏳ এখন যা চলছে — T05 (staging)

> [!NOTE]
> Staging-এ app চালু হয়েছে এবং **শুধু owner-এর email** দিয়ে login করা যায়। আসল Cloudflare-এ JWT যাচাই, owner ID মিল ও database lookup — তিনটিই পাস করেছে।
>
> T05 শেষ করতে বাকি:
>
> 1. Login ছাড়া request Access login-এ ফেরত যায় কি না (কোনো data নয়)
> 2. Android phone থেকে login
> 3. Logout পদ্ধতি যাচাই
>
> Account-এর ID, AUD tag ইত্যাদি private থাকে — **কখনো GitHub-এ commit হয় না।**

---

## 🛡️ মূল নীতি (Architecture decisions)

- **Free-only policy:** শুধু যাচাই করা free model; কোনো automatic paid fallback নেই। Free quota সীমিত এবং বদলাতে পারে।
- **API key শুধু server-এ:** OpenRouter key Worker secret-এ থাকে; browser, export, log বা GitHub-এ কখনো না।
- **সত্যিকারের report:** Final report তৈরি হয় রেকর্ড করা check ও প্রমাণ থেকে — AI-এর লেখা দাবি দিয়ে কোনো failed/unknown কাজকে "success" বানানো যায় না।
- **একজন owner, কোনো public signup নেই:** Cloudflare Access + server-side JWT যাচাই।
- **Team Workflow-এর সীমা:** সর্বোচ্চ ৪টি role, একবার মাত্র repair; পুরো task মিলিয়ে ৮টি model call, ১২টি tool attempt ও ১৫ মিনিট active time।
- **Research & Intelligence:** source URL, retrieval time ও claim-to-source mapping-সহ research। Perplexity optional এবং যাচাই না হওয়া পর্যন্ত **disabled**।

**Tech stack:** React + TypeScript + Vite (PWA) · Cloudflare Worker + D1 + Access · Windows companion (Node.js) · OpenRouter (baseline), Gemini/Groq optional।

---

## 🚀 Developer-দের জন্য

```bash
npm ci                                   # exact pinned dependency install
npm run lint && npm run typecheck        # ESLint + Prettier + TypeScript
npm run test:unit                        # Node unit test
npm run test:integration                 # workerd + local D1 integration test
npm run build                            # web build + worker dry-run bundle
```

Node version: **26.13.0** (`.nvmrc`)। CI কোনো credential বা AI quota ব্যবহার করে না।

```text
RAR-AI/
├── web/            # React PWA controller (UI আসবে T15/T16-এ)
├── worker/src/     # Cloudflare Worker: auth, errors, repositories
├── shared/         # web ও worker-এর common contract ও limit
├── migrations/     # D1 SQL 0001–0005
├── tests/          # unit (Node) ও integration (workerd + local D1)
├── scripts/        # secret scan, owner provisioning
└── docs/           # ছয়টি architecture document
```

---

## 📚 Architecture documents

| # | Document | বিষয় |
|---|---|---|
| 1 | [01_PRD.md](docs/01_PRD.md) | Requirements (R01–R27) ও milestone |
| 2 | [02_AppFlow.md](docs/02_AppFlow.md) | Chat, Agent, device ও approval flow |
| 3 | [03_UI_Spec.md](docs/03_UI_Spec.md) | UI ও design system |
| 4 | [04_TRD.md](docs/04_TRD.md) | Technical architecture, API ও T00 gate register |
| 5 | [05_Schema.md](docs/05_Schema.md) | Database schema ও authorization |
| 6 | [06_Plan.md](docs/06_Plan.md) | ৭৫টি task-এর roadmap ও progress tracker |

Coding agent-এর নিয়ম: [CLAUDE.md](CLAUDE.md) · [.cursorrules](.cursorrules)

---

<div align="center">

**RAR-AI** — Ruhul Amin Revens · Private project · Not production-ready

</div>
