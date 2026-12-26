# RAR-AI bots on the sites · one place

The RAR-AI robot that lives inside the sites is edited **only here**. Each site's repository holds a built copy; never edit those copies.

| Site | Source here | Built copy | How it reaches users |
|---|---|---|---|
| NABIAD Smart Finance Suite | `finance/rarbot.js` | `ruhulaminrevens/nabiad` → `src/rarbot.js` | merged to that repo's `main`, published by its GitHub Pages |
| Finance Suite's door to RAR-AI | `finance/rar-ai-ask/` and `shared/privateData.ts` | `ruhulaminrevens/nabiad` → `supabase/functions/rar-ai-ask/` | deployed to Supabase by hand (that repo's `docs/guides/rar-ai-ask.md`) |
| nabiad.com (WordPress) | `wordpress/rar-ai-admin/` | `ruhulaminrevens/nabiad.com` → `wp-content/plugins/rar-ai-admin/` | installed on the live WordPress (steps below) |
| both | `talk/*.json` | built into `src/rarbot-talk.js` (Finance Suite) and `includes/talk-shop.php`, `includes/talk-staff.php` (nabiad.com) | |
| both | `look.js` | copied into each bot at its `/* @look */` line | |

`look.js` is the one UI file: the robot, its 16 faces, the colour choice, and the chat screen (coloured bubbles with a tail, new messages moving in, typing dots, the time between messages, the arrow to the last message, the bot's face in the header, suggestions a mouse can drag). A change there reaches both sites at their next build. What a bot says and which data it reads stay in that site's own bot file.

`talk/` holds what the bots understand and say, for both sites: `words.json` turns romanized Bangla ("ajker collection koto") and small typing mistakes into the words the rules know; `common.json` is small talk; `finance.json`, `shop.json` and `staff.json` are ready answers about that site's work. `finance/rarbot-talk.js` and `class-rar-ai-talk.php` read them the same way, and also do sums and dates. An entry is `[ [patterns, all must be in the question], [Bangla answers], "English answer", options ]`; the entry with the most patterns wins. Figures never go into `talk/`; they come from the site's own data. The shop file is public: no private fact goes in it.

An administrator can teach the nabiad.com bots without a release: Tools → RAR-AI, one line per answer (`word, word = answer`), kept apart for the customer bot and the staff bot.

## Change a bot

```bash
# 1. edit look.js, finance/rarbot.js or wordpress/rar-ai-admin/**
# 2. build (writes integrations/bot/dist/, which git ignores)
node integrations/bot/build.mjs
# 3. put the built copies into local clones of the two site repositories, then run their tests there
node integrations/bot/build.mjs --sync ../nabiad ../nabiad.com
node integrations/bot/build.mjs --check ../nabiad ../nabiad.com   # every copy matches
```

The built copy of `look.js` has no comments or indents, and Finance Suite's own part leaves out comments on lines of their own, so Finance Suite's `rarbot.js` stays inside its 35,000 B gzip budget (`scripts/check-perf-budget.py` there). `look.js` must not contain `/*` inside a string or a regular expression.

## Tests

- **Shop bot in a conversation:** `php integrations/bot/wordpress/tests/rar-ai-shop-sense.test.php` after a build (needs `php` with pdo_sqlite, no WordPress): follow-ups such as "এর মধ্যে কোনটা ভালো" and "একটা নিবো", the kind of scent, and that every reason given is true.
- **Understanding:** `node integrations/bot/tests/talk.test.cjs` (needs `php`): the JavaScript and the PHP bot read every sentence alike. `node integrations/bot/tests/measure.cjs finance ../nabiad --set questions.cjs`, or `shop` / `staff` with BASE and WP_LOAD as below, asks a list of everyday questions and prints which got no useful answer. A list that was used to mend a rule no longer measures anything; write a fresh one for an honest number.
- **Finance Suite:** in the `nabiad` clone, `node tests/ui/rarbot-test.js` and `node tests/ui/rarbot-live-test.js` (its CI runs them too). The Edge Function: `node tests/unit/rar-ai-ask-test.mjs`.
- **WordPress:** on a throwaway local WordPress with WooCommerce whose `wp-content/plugins/rar-ai-admin` is the built folder (`dist/nabiad.com/wp-content/plugins/rar-ai-admin`):

```bash
export BASE=http://127.0.0.1:8890 WP_LOAD=/path/to/wp-load.php
node integrations/bot/wordpress/tests/rar-ai-bot.test.cjs [screenshot folder]        # staff bot; deletes and re-creates demo data
node integrations/bot/wordpress/tests/rar-ai-shop-bot.test.cjs [screenshot folder]   # customer bot
node integrations/bot/wordpress/tests/rar-ai-staff-app.test.cjs [screenshot folder]  # the bot inside /staff (a stand-in app is copied into mu-plugins for the run)
node integrations/bot/wordpress/tests/rar-ai-chat-look.test.cjs [screenshot folder]  # the chat screen
node integrations/bot/wordpress/tests/rar-ai-talk.test.cjs                          # follow-ups, private figures, taught answers
```

Never point these at a live site; they refuse a BASE that is not local.

## Deploy

Nothing deploys by itself. Each step below needs the owner's yes for that release.

**Finance Suite.** Open a pull request in `ruhulaminrevens/nabiad` with the synced `src/rarbot.js` and `src/rarbot-talk.js`. Merging it to `main` publishes it through that repo's Pages workflow, as for any Finance Suite change.

**nabiad.com.** On the hosting account, in this order:
1. Back up first: a database dump and a `tar` of `wp-content/plugins/rar-ai-admin`, kept outside the web folder (`~/rar-ai-backups/`).
2. Copy the built `rar-ai-admin` folder next to the live one, check every file's sha256 against the build, then swap the folders (the old one goes into the backup folder).
3. Purge LiteSpeed Cache (`wp litespeed-purge all`, with `/opt/alt/php83/usr/bin/php` on that host) and the Hostinger cache.
   The site's `.htaccess` (NABIAD SECURITY HARDENING) must send `microphone=(self)` in Permissions-Policy; `microphone=()` silences the voice for everyone.
4. Open the shop on a PC and a phone width and ask the bot something.

Undo: swap the backed-up folder back and purge the caches again. `rar_ai_shop_on = no` hides the customer bot at once.

## Rules that stay

- The bots answer from rules and the site's own data first. RAR-AI is their parent: the Finance Suite bot may send a question its rules cannot answer to RAR-AI (T152, ADR17), through its own server, after the user agreed once; since T165 with the role from the database, the chat's last lines that hold no number, amount or address, and what the app and its pages are, never a figure, a party or an account (its server drops any line with one). The nabiad.com customer bot asks RAR-AI only when its rules find nothing and only when `RAR_AI_PARENT_URL`, `RAR_AI_PARENT_ID` and `RAR_AI_PARENT_SECRET` are set in wp-config.php (T163, ADR18): the question, the last six lines of the chat and public product facts (name, price, offer, in stock or not, category, a short description), never a phone number, an email address, stock counts, costs, sales, orders or customers. RAR-AI answers with the owner's paid Gemini key and stops at the monthly cap; then the rules' answer stands. The staff bot does the same through its own service token (`RAR_AI_PARENT_STAFF_ID`, `RAR_AI_PARENT_STAFF_SECRET`; T164), with only what the signed-in person may already see in the bot: matching products with price and stock, stock that is out or low and, for shop staff, today's and the last 7 days' order counts and totals by status. Never a shopper, an order's lines, a phone number or an email address.
- The staff bot only drafts; a change is saved after a press on Approve. The customer bot never places an order and saves an address to the checkout only after a press on Save.
- Answers are in Bangla with the usual English terms, also to a question in English. Asked in words ("English-এ বলো"), a bot answers in English until Bangla is asked for. The rule is `tongue()` in both bots; keep the two the same.
- A colour picked for the robot stays in that browser only.
