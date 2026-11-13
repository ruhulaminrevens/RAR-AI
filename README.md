<div align="center">

# 🤖 RAR-AI

### আপনার নিজের Personal AI — Chat · Personal Agent · Team Workflow

Phone, laptop বা PC থেকে command দিন — AI কাজ করবে, progress জানাবে, শেষে প্রমাণসহ report দেবে।

![Status](https://img.shields.io/badge/status-implementation%20in%20progress-1f6feb)
![Progress](https://img.shields.io/badge/tasks-80%20of%20155%20done-2ea043)
![Policy](https://img.shields.io/badge/AI%20models-free%20first-8250df)
![Deploy](https://img.shields.io/badge/deploy-staging%20only-f59e0b)

</div>

> [!IMPORTANT]
> **বর্তমান অবস্থা (৩১ অক্টোবর ২০২৬):** **T00–T22 ও T00b সম্পন্ন**। Staging-এ Chat চলছে, Windows ও Android-এ app install করা যায়।
> **নতুন ChatGPT-ধাঁচের UI** (৩১ অক্টোবর ২০২৬): রং আগের মতোই আছে। শিরোনাম এখন sans font-এ। Sidebar-এ icon-সহ সারি আছে। নতুন chat-এর মাঝখানে "আজ কী নিয়ে সাহায্য করতে পারি?" লেখা থাকে। Composer গোল কোণের, তাতে model বাছাই, mic আর Send আছে। উত্তরের নিচে copy আর স্মৃতির icon থাকে। Light/dark দুটো theme-এই accessibility test চালানো হয়েছে।
> সামনে আসছে: কথা বলে লেখা, PDF/Word/Excel/ছবি, স্মৃতি, opt-in paid fallback আর পরিবারের সদস্যদের Gmail login।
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
| **R — Multi-AI Router** (revision8, ৬ নভেম্বর অনুমোদিত) | এক command-এ RAR-AI ঠিক করবে কোন AI (Claude, GPT, Gemini, DeepSeek, free model) কোন অংশ করবে; শুধু official API key, আপনার অনুমোদিত plan, তথ্যের শ্রেণি P0–P3, provider-প্রতি budget, ভিন্ন AI দিয়ে review। কাজের ক্রম: RAR-AI নিজে → free API → আপনার subscription app-এ হাতে (copy/paste) → paid API (প্রতিবার জিজ্ঞেস করে)। Task T97–T111; আগে ফোন → Windows PC (T28–T46)। |
| **T — Revision 9** (১০ নভেম্বর architecture অনুমোদিত) | একাধিক ব্যবসার আলাদা workspace, শুধু-পড়া WooCommerce (আগে test store), code দিয়ে হিসাব করা report, audit log (১৮০ দিন)। Customer-এর ব্যক্তিগত তথ্য কখনো AI-তে যাবে না। Implementation এখনো অনুমোদিত নয়। Task T112–T123। |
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
| **T05** | Staging deploy ও Access যাচাই — login, login ছাড়া redirect, logout, Android | ✅ আসল Cloudflare-এ পাস |
| **T06** | `/me` ও settings — theme/ভাষা, revision দিয়ে conflict ঠেকানো | ✅ ২২টি test |
| **T07–T08** | Conversation তৈরি, তালিকা, search, rename, delete | ✅ ৫৫টি test |
| **T09** | শুধু free model — paid model ঢোকার পথ বন্ধ, ৫ মিনিটের cache | ✅ ১৭টি test |
| **T10** | Turn reservation — একসাথে একটাই AI call, দিনে ৪৫ ও মিনিটে ১০ সীমা | ✅ ৩৬টি test |
| **T11** | AI streaming adapter — timeout, error, ৩২,০০০ অক্ষরের সীমা, কোনো লুকানো retry নেই | ✅ ৩০টি test |
| **T12** | Live উত্তর (SSE), Stop/cancel, status — ভুয়া "completed" কখনো নয় | ✅ ২১টি test |
| **T13–T14** | JSON backup export/import — সব-বা-কিছুই-না, storage সীমা | ✅ ৩৬টি test |
| **T15** | Design token, বাংলা/English, নিরাপদ Markdown, shared control | ✅ ৪১টি UI test, WCAG contrast যাচাই |
| **T16** | App shell, routing, login/logout lifecycle | ✅ ২৭টি browser (e2e) test |
| **T17** | Chat screen — model বাছাই, live উত্তর, Stop, Copy, Retry | ✅ ২৪টি e2e test |
| **T18** | History, search, rename/delete, একাধিক device-এ সমন্বয় | ✅ ১৬টি e2e test |
| **T19** | Settings ও backup import/export screen | ✅ ২০টি e2e test |
| **T20** | Installable PWA, offline-এ শুধু খালি shell | ✅ ৭টি e2e test · Windows ও Android-এ install করে দেখা হয়েছে |
| **T21** | Security regression ও OWASP Top 10 audit, নিরাপদ request log | ✅ একটি Medium finding ঠিক করা হয়েছে · [audit report](docs/audits/2026-10-31-owasp-t21.md) |
| **T22** | হালখাতা redesign, accessibility ও responsive বাংলা | ✅ axe light/dark · ৩২০px ও ২০০% zoom · owner-এর staging review বাকি |
| **T95** | Google Gemini free-tier (gemini-3.8-flash) Chat-এ | ✅ mock দিয়ে test · owner-এর free API key ও staging পরীক্ষা বাকি |
| **T96** | Groq free plan (gpt-oss-120b, llama-3.3-70b) Chat-এ | ✅ mock দিয়ে test · owner-এর free API key ও staging পরীক্ষা বাকি |
| **T76** | ভয়েস/file/ছবির যাচাই — library বাছাই ও audit, Gemini-তে free ছবি | ✅ gate register · default অনুমোদিত |
| **T77** | স্মৃতি (memory) backend — database, API, AI-কে পাঠানো, backup v2 | ✅ ১৪টি নতুন test |
| **T78** | স্মৃতি screen — profile, নোট, চালু/বন্ধ, chat থেকে "স্মৃতিতে রাখুন", composer-এ চিহ্ন | ✅ ১৪টি নতুন e2e test · axe light/dark |
| **T79** | 🎤 কথা বলে লেখা — browser speech, বাংলা/English, কখনো নিজে পাঠায় না, audio RAR-AI-তে যায় না | ✅ ১০টি unit ও ১৮টি e2e test · owner-এর ফোন/PC-তে বাংলা পরীক্ষা বাকি |
| **T80** | 📄 File যুক্ত করা — txt, md, csv, PDF, Word, Excel; লেখা ফোন/PC-তেই বের হয়, আসল file upload হয় না | ✅ ২৩টি integration ও ৪২টি e2e test · zip bomb, password, scan করা PDF আটকায় |
| **T81** | 📷 ছবি/Camera — ফোনেই ছোট করা হয়, location মুছে যায়; শুধু ছবি পড়তে পারে এমন free model-এ যায়; সংরক্ষিত হয় না | ✅ ২০টি integration ও ১৮টি e2e test · owner-এর Gemini key দিয়ে একটি আসল পরীক্ষা বাকি |
| **T82** | 🛡️ Revision 5 regression — ক্ষতিকর file/স্মৃতি, বিশাল Excel, password PDF, বড় ছবি, notice, keyboard | ✅ ২৬টি নতুন test · notice-এর একটি পুরনো লেখা ঠিক করা হয়েছে |
| **T83** | 💸 Paid fallback-এর যাচাই — OpenRouter দাম, খরচ, key, encryption | ✅ ছয়টি gate পাস · কোনো paid call হয়নি |
| **T84** | 🔐 Paid key vault — admin API, key শুধু AES-GCM encrypted হয়ে থাকে, শেষ ৪ অক্ষর ছাড়া কিছু ফেরত আসে না | ✅ ১৬টি নতুন test · KEY_ENCRYPTION_KEY secret owner দেবেন |
| **T85** | 💳 Paid policy ও free-first routing — free শেষ হলে তবেই paid; ask mode-এ নিশ্চিতকরণ token, auto mode-এ একবার দৃশ্যমান switch; budget ও দৈনিক সীমা concurrent request-এও পার হয় না | ✅ ২৬টি integration ও ১০টি unit test · admin panel UI পরের ধাপ (T86) |
| **T18b** | 🔤 বাংলা search — য়/ড়/ঢ়/ো/ৌ যে keyboard-এই লেখা হোক, শিরোনাম খুঁজে পাওয়া যায়; নতুন শিরোনাম NFC-তে সংরক্ষিত | ✅ ৪টি integration, ৪টি unit ও ১টি e2e test · একটি flaky test ঠিক করা হয়েছে |
| **T86** | 🧾 AI provider ও খরচ পাতা — key (শুধু শেষ ৪ অক্ষর দেখায়), mode, budget, model অনুমোদন; chat-এ paid নিশ্চিতকরণ dialog, fallback বার্তা আর "free / paid · ~$x" চিহ্ন | ✅ ২০টি নতুন e2e test (desktop + mobile, axe light/dark) |
| **T87** | 🛡️ Paid fallback-এর security ও খরচ regression — staging-এ owner-এর উপস্থিতিতে একটা আসল paid উত্তর; ৬টি পাওয়া সমস্যা সমাধান (ছোট খরচ "<$0.0001", key-এর সীমা আবার যাচাই, `:` variant বাদ, অন্য free model-এর ইঙ্গিত, notice, reset period) | ✅ ১০টি নতুন integration, ৫টি e2e ও unit test |
| **T88** | 👨‍👩‍👧 সদস্যদের login-এর যাচাই — Google ও email code চালু, "Family members" policy; owner Google/code দুভাবেই একই owner হিসেবে চেনা গেছে, সদস্য app-এ আটকায় (T89-এর আগে), বাইরের account Cloudflare-এই আটকায় | ✅ owner-এর ফোন ও PC-তে পরীক্ষা |
| **T89** | 👨‍👩‍👧 সদস্যদের database ও পরিচয় — owners table নতুন রূপে (একজন owner + ১০ জন পর্যন্ত সদস্য), প্রথম login-এ email দিয়ে সদস্য চেনা, সদস্য admin পাতায় ঢুকতে পারে না, একজনের chat আরেকজন দেখতে পায় না, owner-এর সদস্য যোগ/বন্ধ/মোছার API | ✅ local ও staging — migration-এর আগে-পরে সব table-এর row মিলেছে, foreign key check ফাঁকা |
| **T90** | 👨‍👩‍👧 পরিবারের free সীমা ভাগাভাগি — পুরো account-এ দিনে ৪৫টি free উত্তর (owner কমাতে পারেন), প্রত্যেক সদস্য নিজের ভাগ পর্যন্ত, বাকিটা owner-এর; একসাথে সর্বোচ্চ ৩টি উত্তর; সদস্যের ভাগ শেষ হলে আলাদা বার্তা | ✅ একসাথে অনেকের send-এর পরীক্ষা |
| **T91** | 👨‍👩‍👧 Settings → সদস্য পাতা — আমন্ত্রণ, দৈনিক ভাগ, বন্ধ/আবার চালু, সরানো (data রাখা বা মুছে ফেলা), পরিবারের pool ও একসাথে কয়টি উত্তর; সদস্যরা owner-এর পাতা দেখতে পান না, নিজের আজকের ভাগ দেখেন | ✅ desktop ও mobile browser test, axe |
| **T92** | 👨‍👩‍👧 সদস্যদের আলাদা রাখার শেষ পরীক্ষা — ৬০টি cross-person চেষ্টা সব "পাওয়া যায়নি", জাল/বন্ধ পরিচয় আটকায়, log-এ email বা লেখা নেই; staging-এ আসল Gmail দিয়ে সদস্য login ও উত্তর, owner শুধু গণনা দেখেন | ✅ automated + owner-এর উপস্থিতিতে staging |
| **T23** | ⚡ গতি ও বিপদের পরীক্ষা — app-এর শুরুর JS ১৭৪.৫ KiB (সীমা ২০০), staging-এ ঢাকা থেকে সব API p95 ৩৫২ ms-এর নিচে; database বন্ধ থাকলে "আবার চেষ্টা" (login চাওয়া নয়); পাঠানোর সঙ্গে সঙ্গে "উত্তর লেখা হচ্ছে…" | ✅ CI-তে bundle সীমা যাচাই |
| **T24** | 🚀 নিরাপদ deploy — আপাতত staging-ই পরিবারের live জায়গা (owner-এর সিদ্ধান্ত); `npm.cmd run deploy:staging` আগে git, build, bundle, migration ও rollback চিহ্ন দেখে, শেষে login ছাড়া API বন্ধ কিনা যাচাই করে; free সীমা যাচাই | ✅ owner-এর PC থেকে deploy, smoke OK |
| **T25** | 💾 Backup ও restore drill — encrypted backup (AES-256-GCM, passphrase), আলাদা database-এ restore করে প্রতিটি table-এর সারি, বাংলা লেখা ও hash মিলিয়ে দেখা; বড় বাংলা উত্তর D1-এর ১০০ KB statement সীমা পেরোলে ভাগ করে import; rollback ও incident নির্দেশিকা ([RUNBOOK](docs/RUNBOOK.md)) | ✅ owner-এর live drill: ১৪টি table, ১৩৬ সারি, বাংলা লেখা ও hash হুবহু মিলেছে (৪৬ সেকেন্ড); production অপরিবর্তিত |
| **T26** | চূড়ান্ত acceptance — staging-এ আসল free AI দিয়ে ২০টি বাংলা/English প্রশ্ন, বাংলা txt/csv/md/Word/Excel/PDF, password PDF, ছবি পড়া, search ও PWA যাচাই | ✅ owner-এর সম্মতি (৬ নভেম্বর) · ১৭/২০ প্রথমবারেই উত্তর; voice dictation, ফোনে install ও sign-out এখনো যাচাই হয়নি (খোলা) |
| **T28** | 🖥️ Agent-এর জন্য Windows PC যাচাই — আপনার PC-তে probe: Windows 11 Pro, সাধারণ user (admin নয়), Node 24, node:sqlite বাংলাসহ ঠিক, app-এ সংযোগ ঠিক, Credential Manager-এ token রাখা/মোছা ঠিক; symlink/junction, ADS, CON.txt, শেষে বিন্দু — এগুলো companion নিজেই আটকাবে; Windows Sandbox নেই, তাই recipe বন্ধ থাকবে | ✅ ৬ নভেম্বর · TRD "T28 executor environment gate" |
| **T29** | 🗄️ Agent-এর database কাঠামো — device, pairing, policy, task, step, attempt, অনুমোদন, event, report ও model-call table (migration 0012–0015); সীমা: user-প্রতি ৩টি device, অপেক্ষায় ১০টি ও মোট ৫০টি task, একসাথে একটিই চলমান task; অন্যের device/task-এ লেখা আটকায়; অনুমোদন একবারই ব্যবহার হয়; মাঝপথে ব্যর্থ হলে পুরো লেখা ফিরে যায় | ✅ ৭ নভেম্বর · ১৯টি নতুন integration test |
| **T30** | 🔗 PC যুক্ত করা (pairing) ও PC-র token — PC একটি handle ও ৮ অক্ষরের code দেখায়; আপনি app-এ handle লিখে code মিলিয়ে নিশ্চিত করেন; PC একবারই token পায় এবং সেটি Windows Credential Manager-এ রাখে (কোনো ফাইলে নয়); ৫ মিনিটে মেয়াদ শেষ; ভুল secret, পুনরায় চেষ্টা বা একসাথে কয়েকবার চেষ্টা আটকায়; PC সরালে token সঙ্গে সঙ্গে বাতিল, অসমাপ্ত task বন্ধ হয় | ✅ ৭ নভেম্বর · ১২টি integration ও ৮টি unit test |
| **T31** | 🛡️ কোন কাজ চলবে তা তিন স্তরে মেলানো — PC নিজে যা দেয়, task তৈরির সময়ের সীমা, আর আপনার দেওয়া স্থায়ী অনুমতি; server কখনো PC-র চেয়ে বেশি অনুমতি দিতে পারে না; স্থায়ী অনুমতির বাইরের কাজে আপনার একবারের অনুমোদন (১০ মিনিট) লাগে, যা ঠিক ওই কাজেই আটকানো; অনুমতি বদলালে পুরোনো সব অনুমোদন বাতিল; PC প্রতিটি কাজের জন্য সর্বোচ্চ ৩০ সেকেন্ডের permit পায়; AI বা ফাইলের লেখা কোনো অনুমোদন দিতে পারে না | ✅ ৭ নভেম্বর · ১৮টি unit ও ৮টি integration test |
| **T32** | 🤖 Agent-এর জন্য যাচাই করা AI model — শুধু এখনই free, ৭ দিনের মধ্যে plan বানানোর ক্ষমতা যাচাই করা, আর provider-এর data নীতি দেখা হয়েছে এমন model; `openrouter/free` বা paid model কখনো নয়; data নীতি বদলালে task থামে; AI-এর উত্তর শুধু নির্দিষ্ট JSON আকারে গ্রহণ, বাড়তি কিছু থাকলে বাতিল; আপাতত Agent বন্ধ, যতক্ষণ না আপনি যাচাই করা model যোগ করেন | ✅ ৭ নভেম্বর · ১০টি unit test |
| **T33** | 📋 Task তৈরি ও PC-র task নেওয়া — একই অনুরোধ দুবার পাঠালেও একটিই task; PC বন্ধ থাকলে "PC-র অপেক্ষায়", চালু হলে সারিতে; একসাথে কয়েকবার নিতে চাইলেও একটিই PC একবার পায়, অন্য PC কখনো নয়; ৬০ সেকেন্ডের lease, ১৫ মিনিটে থামে; PC চুপ হয়ে গেলে "যাচাই দরকার" — আপনি নিশ্চিত না করা পর্যন্ত আবার চলে না; বাতিল ও আবার চালু revision মিলিয়ে | ✅ ৭ নভেম্বর · ১২টি integration test |
| **T34** | 🧠 AI দিয়ে plan বানানো — AI-কে call করার আগেই Chat-এর সাথে একই lease, free quota ও task-এর ৮টি call-এর একটি সংরক্ষিত; নির্দেশের নিয়ম server নিজে যোগ করে, PC বদলাতে পারে না; একই call আবার পাঠালে সংরক্ষিত উত্তর, উত্তর হারালে "অজানা" — আবার AI-কে পাঠানো হয় না; plan শুধু সংরক্ষিত AI-উত্তর থেকে, প্রতিটি ধাপ ও যাচাই-নিয়ম মিলিয়ে; একটি ধাপ সীমার বাইরে গেলে পুরো plan বাতিল; Chat ও Agent-এর ID মিশে যাওয়ার একটি ত্রুটি ধরা পড়ে ঠিক করা হয়েছে | ✅ ৭ নভেম্বর · ৯টি integration ও ৩টি unit test |
| **T35** | 📁 PC-তে ফাইলের কাজ — শুধু অনুমোদিত folder-এর ভেতরে তালিকা দেখা, বাংলা লেখা পড়া (২৫৬ KB পর্যন্ত) ও নতুন ফাইল লেখা; shortcut/junction কখনো অনুসরণ নয়; .ssh, .env, password-ফাইল ইত্যাদি কখনো নয়; পুরোনো ফাইল কখনো মুছে নতুন লেখা নয়; প্রতিটি কাজ আগে খাতায় (journal) লেখা — হঠাৎ বন্ধ হলে আবার চালায় না, ডিস্কে যা আছে তা দেখে মিলিয়ে নেয় | ✅ ৭ নভেম্বর · ১৩টি test |
| **T36** | 🌐 Public web পড়া — শুধু অনুমোদিত website, শুধু https; ঠিকানা যদি কোনোভাবে অফিস LAN, router, এই PC বা cloud-এর গোপন ঠিকানায় পৌঁছায় তবে বন্ধ; যাচাই করা ঠিকানাতেই সংযোগ (DNS-এর চালাকি কাজ করে না); browser নেই — কোনো script চলে না, cookie/login নেই, কিছু download হয় না; প্রতি task-এ সর্বোচ্চ ৫ পাতা, পাতাপ্রতি ১ MB; পাতার লেখা শুধু তথ্য, নির্দেশ নয় | ✅ ৭ নভেম্বর · ৮টি test |
| **T37** | 🔒 Program চালানো (recipe) বন্ধ — নিরাপদভাবে আলাদা করে চালানোর যাচাই করা ব্যবস্থা নেই (আপনার PC-তে Windows Sandbox নেই), তাই PC এই tool কখনো দেখায় না, server plan বা অনুমতিও দিতে পারে না; কোনো shell বা AI-লেখা code চালানোর পথই নেই | ✅ ৭ নভেম্বর · ৫টি test |
| **T38** | 🔁 PC-র পুরো কাজের ধারা — task নেওয়া → AI-এর plan → প্রতিটি ধাপে অনুমতি (দরকার হলে আপনার অনুমোদনের অপেক্ষা) → ফাইল/web-এর কাজ → রসিদ → server-এর যাচাই → ফল AI-কে; PC নিজে আবার hash মিলিয়ে দেখে, যা অনুমোদিত ঠিক সেটাই চালায়; emergency stop চাপলে নতুন কিছু শুরু হয় না; ৮টা call, ১২টা চেষ্টা, ১৫ মিনিট — সীমায় পৌঁছালে থামে; রসিদে ফাইল বা পাতার লেখা যায় না; ফল অজানা হলে task থামে, যাচাই না করা পর্যন্ত আর চলে না | ✅ ৭ নভেম্বর · ১৮টি integration ও ১১টি unit test |
| **T39** | 🩹 PC হঠাৎ বন্ধ হলে বা বাতিল করলে — PC আবার চালু হলে নতুন কাজের আগে খাতা (journal) আর ডিস্ক দেখে আগের অসমাপ্ত ধাপের সত্যিকারের ফল server-কে জানায়, কোনো কাজ আবার চালায় না; ঠিক ফাইলটাই থাকলে "লেখা হয়েছে", কিছু না থাকলে "হয়নি" — তখন যাচাই নিজে থেকেই মিটে যায়; অন্য কোনো ফাইল থাকলে কখনো overwrite নয়, আপনার নিশ্চিত করা লাগে; আপনি নিশ্চিত করার পর পুরোনো খবর আর গ্রহণ হয় না; বাতিল করা task আর কখনো চলে না | ✅ ৭ নভেম্বর · ১২টি integration ও ১১টি unit test |
| **T40** | 📋 কাজ শেষের রিপোর্ট — কাজ সফল কি না ঠিক করে server নিজে, রসিদ আর যাচাই দেখে, AI-এর কথায় নয়; একটা যাচাইও ব্যর্থ বা অজানা থাকলে "সম্পন্ন" লেখা হয় না; রিপোর্টে কোন যাচাই পাস/ফেল, কোন ফাইল তৈরি (শুধু পথ ও hash — ফাইল PC-তেই থাকে), কোন web পাতা দেখা, কী ভুল, কী অজানা, আর call/চেষ্টা/সময়ের সংখ্যা — সব সংখ্যা code থেকে; AI-এর লেখা সারাংশ আলাদা চিহ্ন দিয়ে; রিপোর্ট JSON হিসেবে download, তাতে কোনো key, token, email বা ফাইলের লেখা নেই | ✅ ৭ নভেম্বর · ১৩টি integration ও ৬টি unit test |
| **T41** | 🖥️ Agent-এর পর্দা — Chat \| Agent বদলানোর বোতাম (শুধু owner); নতুন কাজ দেওয়ার ফর্ম (কম্পিউটার, ফোল্ডার, AI model, অনুমতির তালিকা, সীমা); কাজের তালিকা; কাজের পাতা: অবস্থা, থামানো, আবার চালানো ("যাচাই দরকার" হলে আগে নিশ্চিত করতে হয়), প্রতিটি ধাপ, অনুমোদনের কার্ড (ফাইলে ঠিক কী লেখা হবে তা দেখায়, পুরোনো হলে অনুমোদন বন্ধ), রিপোর্ট ও download; Chat-এর Send কখনো কাজ চালায় না | ✅ ৭ নভেম্বর · ২৬টি browser ও ৩টি integration test |
| **T41b** | ✍️ আপনার নির্দেশ যোগ করা (Respond) — অপেক্ষায় থাকা বা আপনার সিদ্ধান্তের অপেক্ষায় থাকা কাজে ৬,০০০ অক্ষর পর্যন্ত নির্দেশ; পরের বার AI সেটা কাজের সাথে পড়ে; পুরোনো plan বাদ যায়, তার অনুমোদন আর কাজে লাগে না; নির্দেশ নিজে কিছু চালায় না; ফল যাচাই বাকি থাকলে আগে যাচাই | ✅ ৭ নভেম্বর · ৫টি integration ও ২টি browser test |
| **T42** | 🔗 কম্পিউটার যুক্ত করা ও অনুমতির পর্দা — PC-তে দেখানো pairing code দিয়ে খোঁজা, কম্পিউটারের নাম আর মিলিয়ে দেখার code মিলিয়ে নিশ্চিত করা বা বাতিল; যুক্ত কম্পিউটারের তালিকা (online কি না, emergency stop, কোন ফোল্ডার দেয়), সরানো; অনুমতির পর্দা: কম্পিউটার নিজে যা দেয় তার বেশি কখনো নয় — কোন ফোল্ডার পড়বে, কোথায় নতুন ফাইল বানাবে, কোন website, AI provider-কে কী পাঠানো যাবে; কোনো token, key বা PC-র path কখনো দেখায় না | ✅ ৭ নভেম্বর · ১৬টি browser test |
| **T43** | 📋 রিপোর্ট, provider অবস্থা ও আপডেট ধরা — ট্যাব আবার খুললে, focus পেলে বা নেট ফিরলে সঙ্গে সঙ্গে নতুন অবস্থা; খরচ-সীমা নয় এমন কারণে থামা কাজের আলাদা বার্তা; রিপোর্টে "ফাইল শুধু ওই কম্পিউটারে" নোট ও redirect-করা ঠিকানা; Settings-এ শুধু-দেখার Free AI provider অবস্থা (কোনো key/বোতাম নেই); শুরুর JS ১৮৬.০ KiB | ✅ ৭ নভেম্বর · ১৬টি browser test |
| **T17b** | ⏳ Model তালিকা লোড হওয়ার সময় সঠিক বার্তা — sign-in-এর পরপর তালিকা আসতে দেরি হলে আগে ভুলের মতো "আগে একটি free model বেছে নিন" দেখাত; এখন দেখায় "Free model খোঁজা হচ্ছে…", তালিকা এলে model আর Free badge; screen reader একবারই শোনে | ✅ ৮ নভেম্বর · ৪টি browser test |
| **T22b** | 👤 Sidebar-এর নিচে account row — আপনার পছন্দে ChatGPT-এর মতো: উপরে নতুন চ্যাট, ইতিহাস (owner-এর জন্য Agent, কম্পিউটার); নিচে নাম ও ভূমিকা, চাপলে মেনু: সেটিংস, সহায়তা, লগ আউট; keyboard ও screen reader দিয়েও চলে | ✅ ৮ নভেম্বর · ৬টি browser test |
| **T97** | 🔍 Multi-AI Router-এর provider যাচাই — OpenAI, Anthropic, Gemini, DeepSeek, OpenRouter, Groq-এর official পাতা থেকে ঠিকানা, key, দাম, খরচের সীমা, data কতদিন রাখে ও Bangladesh-এ চলে কি না লিখে রাখা; আপনার সিদ্ধান্ত: এখন কোনো paid provider নয়, পরে চালু হলে প্রতিটিতে মাসে সর্বোচ্চ $৫, DeepSeek বন্ধ | ✅ ৮ নভেম্বর · শুধু docs, কোড নয় |
| **T98** | 🔌 সব AI provider-এর জন্য একটাই নিয়ম — প্রতিটি অনুরোধে ঠিক একটি model, নির্দিষ্ট official ঠিকানা, কোনো fallback/tool নয়; provider নিজে যত token জানায় শুধু সেটাই রাখা (অনুমান নয়); তারিখসহ model তালিকার database (দাম, data নীতি); পুরনো (৩০ দিনের বেশি), দাম-অজানা বা নীতি-ছাড়া model paid/গোপন কাজে চলবে না | ✅ ৮ নভেম্বর · ১২টি unit ও ৫টি integration test |
| **T103** | 🔐 Data-র শ্রেণি ও বাইরে পাঠানোর ছাঁকনি — P0 সর্বজনীন, P1 ব্যক্তিগত (মূল), P2 গোপন ব্যবসা, P3 গোপন তথ্য; password, PIN, card নম্বর (Luhn), হিসাব নম্বর, API key, private key ধরা পড়লে (বাংলা লেখাসহ) অনুরোধ কখনো বাইরে যায় না; P2 শুধু অনুমোদিত provider-এ; দুর্বল নীতির provider-এ সরে যাওয়া বন্ধ; প্রতিটি পাঠানোর হিসাব থাকে, লেখা নয় | ✅ ৮ নভেম্বর · ৯টি unit ও ৬টি integration test |
| **T95b** | 🩺 Gemini-র সমস্যার মূল কারণ ও সমাধান — gemini-3.8-flash Google-এর দিকে ব্যস্ত থাকায় ৯০ সেকেন্ড চুপ থাকত; এখন কিছু না এলে ২৫ সেকেন্ডে থামে, ব্যস্ত (503) হলে "ব্যস্ত, অন্য free model বেছে নিন" দেখায়; staging-এ আপনার উপস্থিতিতে OpenRouter free আর Gemini 3.1 Flash Lite উত্তর দিয়েছে | ✅ ৯ নভেম্বর · ৩টি নতুন unit test · staging smoke |
| **T82b** | 🧭 AI-কে app-এর সত্যিকারের তথ্য — কোন ফাইল দেওয়া যায়, স্মৃতি কোথায় (Settings → Memory বা উত্তরের নিচের icon), chat server-এ থাকে, offline/app-store/developer mode নেই; জানা না থাকলে "নিশ্চিত নই, Settings বা Help দেখুন"; স্মৃতি খালি থাকলে কীভাবে মনে রাখাবেন তা বলে; Agent/খরচ/সদস্যের কথা শুধু owner-কে | ✅ ১০ নভেম্বর · ১টি unit ও ৩টি integration test |
| **T19b** | 📤 একটি chat download, print ও share — chat-এর ⋮ মেনুতে Markdown বা HTML file, Print / PDF (শুধু chat, sidebar ছাড়া, সাদা কাগজে কালো লেখা), আর ফোনে Share; লম্বা chat-ও পুরোটা আসে, না এলে file-এই কারণ লেখা থাকে; file তৈরি হয় আপনার device-এই, কোনো key, স্মৃতি বা গোপন নির্দেশ থাকে না | ✅ ১০ নভেম্বর · ৬টি unit ও ১২টি browser test |
| **T87b** | 🧮 Claude আর GPT-এর আলাদা মাসিক সীমা — প্রতিটায় default $৫, মোট মাসিক budget-এর ভেতরে; Settings → AI provider ও খরচ-এ বদলানো যায়, ০ দিলে বন্ধ; একসাথে অনেক request এলেও কোনো সীমা পার হয় না; সীমা শেষ হলে অন্য provider-এ নিজে থেকে যায় না | ✅ ১০ নভেম্বর (code) · ৪টি integration ও ১টি browser test · staging-এ database বদল আপনার পরের deploy-এ |
| **T96b** | ☁️ Cloudflare Workers AI — চতুর্থ free AI provider (প্রতিদিন ১০,০০০ neuron free); app নিজের হিসাবে দিনে এমন সংখ্যক উত্তরই দেয় যাতে সবচেয়ে বেশি খরচের ক্ষেত্রেও free সীমা পার না হয়; ফাইল ছাড়া শুধু লেখা; database-এর ৪টি table নতুন করে বানানো, প্রতিটি সারি হুবহু রেখে | ✅ ১০ নভেম্বর (code) · ৬টি unit ও ৬টি integration test · staging-এ আপনার deploy ও token বাকি ([RUNBOOK](docs/RUNBOOK.md) ৭) |
| **T87c** | 🎯 নিজে বেছে Claude/GPT — paid চালু থাকলে model তালিকায় free-এর পরে "Paid" অংশ; বাছলে প্রতিবার খরচ দেখিয়ে আপনার "হ্যাঁ" নেয় (auto mode-এও); মোট budget, দৈনিক সীমা ও Claude/GPT-এর আলাদা সীমা মেনে; নতুন chat আবার free দিয়ে শুরু; সদস্যরা দেখতেই পান না; ছবি দিলে paid নয় | ✅ ১০ নভেম্বর (code) · ৪টি integration ও ২টি browser test · আসল paid উত্তর আপনার credit ও সিদ্ধান্তে |

**মোট test:** unit ৩৯৫টি · integration ৫৭০টি · browser (Playwright, desktop ও mobile, production CSP-সহ) ৩৫১টি — সব পাস। AI provider সব test-এ mock করা, কোনো আসল quota খরচ হয়নি।
বিস্তারিত command, তারিখ ও commit: [docs/06_Plan.md](docs/06_Plan.md)।

### 🔍 Research থেকে গুরুত্বপূর্ণ সিদ্ধান্ত

- **TypeScript 6.0.3** নেওয়া হয়েছে — TS 7 এখনো typescript-eslint support করে না।
- Cloudflare-এর পুরনো test package deprecated, তাই **`@cloudflare/vitest-plugin`** ব্যবহার করা হয়েছে।
- **Cloudflare Zero Trust Free = $0** (৫০ user পর্যন্ত); আগস্ট ২০২৬ থেকে workers.dev-ও Access দিয়ে রক্ষা করা যায় — domain কিনতে হবে না বলে আশা করা যায়।
- Static Assets-যুক্ত Worker-এ `ctx.access` আসে না — তাই নিজস্ব JWT check রাখার সিদ্ধান্তই সঠিক।
- **D1 Free:** প্রতি query-তে সর্বোচ্চ ১০০ parameter, ৭ দিনের Time Travel backup; `sqlite_version()` নিষিদ্ধ।
- **OpenRouter free model:** প্রতি মিনিটে ২০, প্রতিদিন ৫০ request — app-এর নিজস্ব limit ৪৫/দিন।

---

## ⏳ পরের ধাপ

> [!NOTE]
> - ✅ **১০ নভেম্বর staging-এ deploy হয়েছে:** backup drill-এ data মিলেছে, migration 0021 ও 0022 চলেছে, Worker version 17de1ec1, smoke OK, foreign key check পরিষ্কার।
> - ✅ **Revision 9-এর architecture অনুমোদিত** (১২টা সিদ্ধান্ত)। ছয়টা document হালনাগাদ হয়েছে। Code, migration বা deploy-এর জন্য আলাদা অনুমোদন লাগবে।
> - ✅ **১১ নভেম্বর আপনার চূড়ান্ত সিদ্ধান্ত** ([APPROVAL_REGISTER](docs/APPROVAL_REGISTER.md)):
>   - Agent-এর জন্য Service Token দিয়ে Service Auth গ্রহণ করা হয়েছে। **T44a-এর code আর automated test সম্পন্ন।** Dashboard বদল আর deploy এখনো অনুমোদিত নয়।
>   - Projects/folders (৮টা) আর Chat-এ গোপন তথ্যের সুরক্ষা (৭টা, বন্ধ করার কোনো switch নেই)-এর সব সুপারিশ অনুমোদিত।
>   - ✅ T125 (sidebar-এর ⋯ / চেপে ধরে রাখার menu: নাম বদল, মুছা) code-এ সম্পন্ন — আপনার Android-এ যাচাইয়ের অপেক্ষায়।
>   - ✅ T126 (keyboard খুললে composer আর Send দেখা যাবে) code-এ সম্পন্ন — আপনার Android-এ যাচাইয়ের অপেক্ষায়।
>   - ✅ T127 (পুরনো বার্তা পড়ার সময় page নড়বে না, ফিরে এলে আগের জায়গা, "সর্বশেষ বার্তায় যান" বোতাম) code-এ সম্পন্ন — আপনার Android-এ যাচাইয়ের অপেক্ষায়।
>   - কাজের ক্রম: T44a → mobile-এর ছোট কাজ (T125–T127) → গোপন তথ্যের সুরক্ষা (T128a–c) → Projects (T124a–d) → Revision 9 (T112–T123)। প্রতিটা শুরুর আগে আলাদা অনুমোদন লাগবে।
> - Claude/GPT সত্যি ব্যবহার করতে চাইলে OpenRouter credit কেনা আপনার সিদ্ধান্ত ([PAID_API_FEASIBILITY](docs/PAID_API_FEASIBILITY.md))।

| ধাপ | কাজ | Task |
|---|---|---|
| 4b | 🎤 কথা বলে লেখা · 📄 txt/csv/PDF/Word/Excel · 📷 ছবি/camera (যাচাইয়ের পরে) · 🧠 স্মৃতি | T76–T82 |
| 4c | 💸 Opt-in paid fallback — আগে free, তারপর owner-এর দেওয়া key ও খরচ-সীমার মধ্যে (শুধু Chat) | T83–T87 |
| 4d | 👨‍👩‍👧 পরিবারের সদস্য — Gmail login, প্রত্যেকের chat গোপন, দৈনিক সীমা | T88–T92 |
| 4e | 🆕 আরও free model — Google Gemini (free tier) ও Groq; Grok-এর free tier নেই, তাই শুধু পরে paid হিসেবে | T95–T96 |
| 4–5 | Performance, production config, backup restore, final acceptance, release (আলাদা অনুমতিতে) | T23–T27 |

---

## 🛡️ মূল নীতি (Architecture decisions)

- **Free-first policy:** আগে সবসময় যাচাই করা free model। Free শেষ হলে শুধু Chat-এ, owner নিজে চালু করলে, নিজের দেওয়া key ও খরচ-সীমার মধ্যে paid model (ask বা auto mode)। Default বন্ধ। Agent/Team শুধু free। Free quota সীমিত এবং বদলাতে পারে।
- **API key শুধু server-এ:** OpenRouter key Worker secret-এ থাকে; browser, export, log বা GitHub-এ কখনো না।
- **সত্যিকারের report:** Final report তৈরি হয় রেকর্ড করা check ও প্রমাণ থেকে — AI-এর লেখা দাবি দিয়ে কোনো failed/unknown কাজকে "success" বানানো যায় না।
- **Owner ও আমন্ত্রিত পরিবার, কোনো public signup নেই:** Gmail (Google বা email code) দিয়ে Cloudflare Access + server-side JWT যাচাই; প্রত্যেকের chat আলাদা ও গোপন।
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
npm run test:e2e                         # web build + Playwright (desktop/mobile) + axe accessibility
npm run build                            # web build + worker dry-run bundle
```

Node version: **26.13.0** (`.nvmrc`)। CI কোনো credential বা AI quota ব্যবহার করে না।

```text
RAR-AI/
├── web/            # React PWA (হালখাতা design, বাংলা/English, chat, history, settings)
├── worker/src/     # Cloudflare Worker: auth, errors, repositories
├── shared/         # web ও worker-এর common contract ও limit
├── migrations/     # D1 SQL 0001–0005
├── tests/          # unit, integration (workerd + local D1), e2e (Playwright + axe)
├── scripts/        # secret scan, owner provisioning
└── docs/           # ছয়টি architecture document
```

---

## 📚 Architecture documents

| # | Document | বিষয় |
|---|---|---|
| 1 | [01_PRD.md](docs/01_PRD.md) | Requirements (R01–R51) ও milestone |
| 2 | [02_AppFlow.md](docs/02_AppFlow.md) | Chat, Agent, device ও approval flow |
| 3 | [03_UI_Spec.md](docs/03_UI_Spec.md) | UI ও design system |
| 4 | [04_TRD.md](docs/04_TRD.md) | Technical architecture, API ও T00 gate register |
| 5 | [05_Schema.md](docs/05_Schema.md) | Database schema ও authorization |
| 6 | [06_Plan.md](docs/06_Plan.md) | ১৫৫টি task-এর roadmap ও progress tracker |
| — | [AUDIT_2026-11-13.md](docs/AUDIT_2026-11-13.md) | ১৩ নভেম্বরের deep audit ও production roadmap (finding → task তালিকা 06_Plan.md-তে) |
| — | [APPROVAL_REGISTER.md](docs/APPROVAL_REGISTER.md) | আপনার সব অনুমোদন ও না-অনুমোদন, তারিখসহ |
| — | [REVISION9_PROPOSAL.md](docs/REVISION9_PROPOSAL.md) | Revision 9 প্রস্তাব (অনুমোদিত সিদ্ধান্ত 01_PRD.md-তে) |
| — | [PROJECTS_PROPOSAL.md](docs/PROJECTS_PROPOSAL.md) | ব্যক্তিগত Projects/folder, chat সরানো, project নির্দেশনা (প্রস্তাব) |
| — | [CHAT_SECRET_PROTECTION_DESIGN.md](docs/CHAT_SECRET_PROTECTION_DESIGN.md) | Chat-এ password/card/key সুরক্ষার design (প্রস্তাব) |
| — | [ACCESS_SERVICE_AUTH_FEASIBILITY.md](docs/ACCESS_SERVICE_AUTH_FEASIBILITY.md) | Agent machine route-এর নিরাপদ login (Bypass-এর বিকল্প) |
| — | [RUNBOOK.md](docs/RUNBOOK.md) | Backup, restore, rollback ও incident-এর ধাপ (owner-এর জন্য) |

Coding agent-এর নিয়ম: [CLAUDE.md](CLAUDE.md) · [.cursorrules](.cursorrules)

---

<div align="center">

**RAR-AI** — Ruhul Amin Revens · Private project · Not production-ready

</div>
