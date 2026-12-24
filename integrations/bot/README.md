# RAR-AI bots on the sites · one place

The RAR-AI robot that lives inside the sites is edited **only here**. Each site's repository holds a built copy; never edit those copies.

| Site | Source here | Built copy | How it reaches users |
|---|---|---|---|
| NABIAD Smart Finance Suite | `finance/rarbot.js` | `ruhulaminrevens/nabiad` → `src/rarbot.js` | merged to that repo's `main`, published by its GitHub Pages |
| Finance Suite's door to RAR-AI | `finance/rar-ai-ask/` and `shared/privateData.ts` | `ruhulaminrevens/nabiad` → `supabase/functions/rar-ai-ask/` | deployed to Supabase by hand (that repo's `docs/guides/rar-ai-ask.md`) |
| nabiad.com (WordPress) | `wordpress/rar-ai-admin/` | `ruhulaminrevens/nabiad.com` → `wp-content/plugins/rar-ai-admin/` | installed on the live WordPress (steps below) |
| both | `look.js` | copied into each bot at its `/* @look */` line | |

`look.js` is the one UI file: the robot, its 16 faces, the colour choice, and the chat screen (coloured bubbles with a tail, new messages moving in, typing dots, the time between messages, the arrow to the last message, the bot's face in the header, suggestions a mouse can drag). A change there reaches both sites at their next build. What a bot says and which data it reads stay in that site's own bot file.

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

- **Finance Suite:** in the `nabiad` clone, `node tests/ui/rarbot-test.js` and `node tests/ui/rarbot-live-test.js` (its CI runs them too). The Edge Function: `node tests/unit/rar-ai-ask-test.mjs`.
- **WordPress:** on a throwaway local WordPress with WooCommerce whose `wp-content/plugins/rar-ai-admin` is the built folder (`dist/nabiad.com/wp-content/plugins/rar-ai-admin`):

```bash
export BASE=http://127.0.0.1:8890 WP_LOAD=/path/to/wp-load.php
node integrations/bot/wordpress/tests/rar-ai-bot.test.cjs [screenshot folder]        # staff bot; deletes and re-creates demo data
node integrations/bot/wordpress/tests/rar-ai-shop-bot.test.cjs [screenshot folder]   # customer bot
node integrations/bot/wordpress/tests/rar-ai-staff-app.test.cjs [screenshot folder]  # the bot inside /staff (a stand-in app is copied into mu-plugins for the run)
node integrations/bot/wordpress/tests/rar-ai-chat-look.test.cjs [screenshot folder]  # the chat screen
```

Never point these at a live site; they refuse a BASE that is not local.

## Deploy

Nothing deploys by itself. Each step below needs the owner's yes for that release.

**Finance Suite.** Open a pull request in `ruhulaminrevens/nabiad` with the synced `src/rarbot.js`. Merging it to `main` publishes it through that repo's Pages workflow, as for any Finance Suite change.

**nabiad.com.** On the hosting account, in this order:
1. Back up first: a database dump and a `tar` of `wp-content/plugins/rar-ai-admin`, kept outside the web folder (`~/rar-ai-backups/`).
2. Copy the built `rar-ai-admin` folder next to the live one, check every file's sha256 against the build, then swap the folders (the old one goes into the backup folder).
3. Purge LiteSpeed Cache (`wp litespeed-purge all`, with `/opt/alt/php83/usr/bin/php` on that host) and the Hostinger cache.
   The site's `.htaccess` (NABIAD SECURITY HARDENING) must send `microphone=(self)` in Permissions-Policy; `microphone=()` silences the voice for everyone.
4. Open the shop on a PC and a phone width and ask the bot something.

Undo: swap the backed-up folder back and purge the caches again. `rar_ai_shop_on = no` hides the customer bot at once.

## Rules that stay

- The bots answer from rules and the site's own data first. The nabiad.com bots call no AI model and send nothing out. The Finance Suite bot may send a question its rules cannot answer to RAR-AI (T152, ADR17), through its own server, after the user agreed once; amounts, numbers and party names stay in. The customer bot is never connected to private notes.
- The staff bot only drafts; a change is saved after a press on Approve. The customer bot never places an order and saves an address to the checkout only after a press on Save.
- Answers are in Bangla with the usual English terms, also to a question in English. Asked in words ("English-এ বলো"), a bot answers in English until Bangla is asked for. The rule is `tongue()` in both bots; keep the two the same.
- A colour picked for the robot stays in that browser only.
