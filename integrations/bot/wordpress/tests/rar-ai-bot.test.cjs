#!/usr/bin/env node
/* RAR-AI bot test on a throwaway local WordPress filled by seed-test-site.php. No live site, no AI, SpeechRecognition is a fake.
 * Usage: BASE=http://127.0.0.1:8890 WP_LOAD=/path/to/wp-load.php node tests/rar-ai-bot.test.js [screenshot folder]
 */
"use strict";
const { chromium } = require("playwright"), { execFileSync } = require("child_process"), path = require("path");
const BASE = process.env.BASE, WP = process.env.WP_LOAD, SHOTS = process.argv[2];
if (!/^http:\/\/(127\.0\.0\.1|localhost)[:/]/.test(BASE + "/")) { console.error("BASE must be a local test site."); process.exit(1); }
const fails = [], N = s => s.normalize("NFC").replace(/\u00A0/g, " ");
const ok = (c, m, x = "") => { console.log(`${c ? "ok  " : "FAIL"} ${m}${c ? "" : " " + JSON.stringify(x)}`); if (!c) fails.push(m); };
const php = code => execFileSync("php", ["-d", "error_reporting=0", "-r", `$_SERVER['HTTP_HOST']='127.0.0.1';require '${WP}';global $wpdb;${code}`], { encoding: "utf8" }).trim();
const FAKE_SR = () => {
  window.__sr = [];
  window.webkitSpeechRecognition = window.SpeechRecognition = class {
    start() { this.live = true; window.__sr.push(this); }
    abort() { if (this.live) { this.live = false; setTimeout(() => this.onend && this.onend(), 0); } }
    hear(t) { const r = [{ transcript: t }]; r.isFinal = true; this.onresult({ results: [r] }); this.live = false; this.onend(); }
    fail(e) { this.onerror({ error: e }); this.live = false; this.onend(); }
  };
  window.RARBOT_TTS = { speak: async t => { (window.__said ||= []).push(t); }, stop() { } };
};
const inside = (r, vp) => r && r.x >= 0 && r.y >= 0 && r.x + r.width <= vp.width + .5 && r.y + r.height <= vp.height + .5;
const apart = (a, b) => a.x + a.width <= b.x + .5 || b.x + b.width <= a.x + .5 || a.y + a.height <= b.y + .5 || b.y + b.height <= a.y + .5;

(async () => {
  const seed = JSON.parse(execFileSync("php", ["-d", "sendmail_path=/bin/true", path.join(__dirname, "seed-test-site.php")], { encoding: "utf8", env: { ...process.env } }).trim().split("\n").pop());
  const [A, B, , D, E] = seed.products, edit = id => `/wp-admin/post.php?post=${id}&action=edit`;
  const browser = await chromium.launch();
  const ctxOf = async (extra = {}) => { const c = await browser.newContext({ viewport: { width: 1280, height: 800 }, ...extra }); await c.addInitScript(FAKE_SR); await c.route(u => !u.href.startsWith(BASE), r => r.abort()); return c; };
  const login = async (page, user) => { await page.goto(BASE + "/wp-login.php"); await page.waitForTimeout(300); await page.fill("#user_login", user); await page.fill("#user_pass", "pass"); await Promise.all([page.waitForURL(u => !/wp-login/.test(u.href)), page.click("#wp-submit")]); };
  const count = page => page.locator("#log .m").count();
  const settled = page => page.waitForFunction(() => { const m = document.getElementById("rarbot").shadowRoot.querySelectorAll("#log .m"); return m.length && !m[m.length - 1].classList.contains("typing"); });
  const openChat = async page => { if (!await page.locator("#chat").isVisible()) await page.click("#bot"); await settled(page); };
  const ask = async (page, q) => { const n = await count(page); await page.fill("#q", q); await page.keyboard.press("Enter"); await page.waitForFunction(k => { const m = document.getElementById("rarbot").shadowRoot.querySelectorAll("#log .m"); return m.length >= k && !m[m.length - 1].classList.contains("typing"); }, n + 2); return N(await page.locator("#log .m").last().innerText()); };
  const desc = id => php(`echo get_post(${id})->post_content;`);
  const watch = page => { page.errs = []; page.on("pageerror", e => page.errs.push(e.message)); };
  const shot = async (page, name) => { if (SHOTS) await page.screenshot({ path: path.join(SHOTS, name) }); };
  try {
    /* 1. who gets the bot */
    {
      const c = await ctxOf(), p = await c.newPage(); let html = "";
      for (const u of ["/", `/?p=${A}`, "/shop/"]) html += await (await p.request.get(BASE + u)).text();
      ok(!/rar-ai-bot|RAR_AI_BOT/.test(html), "visitor: shop pages carry nothing of the bot");
      const open = []; for (const [m, u] of [["get", "/log"], ["post", "/ask"], ["post", "/hello"], ["post", "/approve"], ["post", "/undo"], ["delete", "/log"]]) { const r = await p.request[m](BASE + "/wp-json/rar-ai-bot/v1" + u, { data: { text: "x", id: 1 } }); if (r.status() !== 401) open.push([m, u, r.status()]); }
      ok(!open.length, "visitor: every route refuses", open);
      for (const u of ["buyer", "editor1"]) {
        const c2 = await ctxOf(), q = await c2.newPage(); await login(q, u); await q.goto(BASE + `/?p=${A}`); const has = await q.evaluate(() => !!window.RAR_AI_BOT);
        await q.goto(BASE + "/wp-admin/profile.php"); const nonce = await q.evaluate(() => window.wpApiSettings?.nonce || "");
        const own = nonce || await q.evaluate(async () => (await fetch("/wp-admin/admin-ajax.php?action=rest-nonce")).text());
        const r = await q.request.get(BASE + "/wp-json/rar-ai-bot/v1/log", { headers: { "X-WP-Nonce": own } }); ok(!has && r.status() === 403, `${u}: no bot, and the routes refuse`, [has, r.status()]); await c2.close();
      }
      await c.close();
    }
    /* 2. PC and phone */
    for (const vp of [{ width: 1280, height: 800 }, { width: 390, height: 780 }]) {
      const tag = vp.width + "px", phone = vp.width < 600, c = await ctxOf({ viewport: vp, deviceScaleFactor: SHOTS ? 2 : 1, ...(phone && { hasTouch: true, isMobile: true }) }), page = await c.newPage(); watch(page);
      const user = phone ? "karim" : "foysal", Name = phone ? "Karim" : "Foysal", bot = page.locator("#bot"), chat = page.locator("#chat"), voice = page.locator("#voice");
      await login(page, user); await page.waitForTimeout(400);
      ok(await page.locator("#tip").isVisible() && N(await page.locator("#tip").innerText()).includes(Name + "!"), `${tag}: greeted by name beside the bot right after sign-in`, page.url()); await shot(page, `${phone ? "phone" : "pc"}-1-hello.png`);
      await page.goto(BASE + "/wp-admin/edit.php?post_type=product"); await page.waitForTimeout(300);
      const bad = [];
      for (const [x, y] of [[60, 110], [vp.width - 60, 110], [60, vp.height - 70], [vp.width - 60, vp.height - 70], [vp.width / 2, vp.height / 2], [vp.width - 60, vp.height / 2]]) {
        const b = await bot.boundingBox(); await page.mouse.move(b.x + 38, b.y + 42); await page.mouse.down(); await page.mouse.move(x, y, { steps: 6 }); await page.mouse.up();
        if (await chat.isVisible()) bad.push("drag opened the chat"); const a = await bot.boundingBox(); if (Math.hypot(a.x + 38 - x, a.y + 42 - y) > 30 || !inside(a, vp)) bad.push(["bot", x, y, a]);
        await bot.click(); const k = await chat.boundingBox(); if (!inside(k, vp) || !apart(a, k) || k.height < 220) bad.push(["chat", x, y, a, k]); await settled(page); await bot.click();
      }
      ok(!bad.length, `${tag}: drags anywhere; chat stays inside the screen and off the bot`, bad);
      await openChat(page); let t = N(await page.locator("#log .m").first().innerText());
      ok(await count(page) === 1 && t.includes(Name + "!") && t.includes("order 2 টা") && t.includes("Processing-এ আছে 1 টা") && t.includes("stock শেষ 1 টা"), `${tag}: one greeting, with the right figures`, t);
      t = await ask(page, "আজকের বিক্রি কত?"); ok(t.includes("order 3 টা") && t.includes("৳ 2,300") && t.includes("Cancelled: 1, ৳ 250"), `${tag}: today's sales leave out the cancelled order`, t); await shot(page, `${phone ? "phone" : "pc"}-2-sales.png`);
      t = await ask(page, "গতকালের বিক্রি কত?"); ok(t.includes("৳ 1,050"), `${tag}: yesterday`, t);
      t = await ask(page, "sales last 7 days"); ok(t.includes("গত ৭ দিনে মোট order 5 টা") && t.includes("৳ 3,350"), `${tag}: an English question is answered in Bangla`, t);
      t = await ask(page, "English-এ বলো"); ok(/All right/.test(t), `${tag}: English when asked for in words`, t); t = await ask(page, "গত ৭ দিনের বিক্রি কত?"); ok(t.includes("5 orders"), `${tag}: then every answer is in English`, t);
      await page.reload(); await page.waitForTimeout(400); if (!await chat.isVisible()) await openChat(page); await settled(page); t = await ask(page, "রাগ দেখাও"); ok(/Here you go/.test(t), `${tag}: also on the next page`, t);
      t = await ask(page, "বাংলায় বলো গত ৭ দিনের বিক্রি কত?"); ok(t.includes("গত ৭ দিনে মোট order 5 টা"), `${tag}: Bangla again when asked for, with the answer to the question beside it`, t);
      t = await ask(page, "কোনটার stock শেষ?"); ok(/শেষ 1 টা[^]*Body Spray C[^]*Perfume E 100ml: 1[^]*Perfume B 50ml: 2/.test(t) && !t.includes("Spray A"), `${tag}: stock out and low`, t);
      t = await ask(page, "Perfume B এর দাম কত?"); ok(t.includes("৳ 890") && t.includes("Stock: 2"), `${tag}: one product`, t);
      t = await ask(page, "demo perfume কত আছে"); ok(t.includes("কোনটার") && t.includes("Perfume B") && t.includes("Perfume E"), `${tag}: asks which one when several fit`, t);
      t = await ask(page, "কোন product-এর description নেই?"); ok(t.includes(phone ? "1 টা" : "2 টা") && t.includes("Attar D") === !phone && t.includes("Perfume E"), `${tag}: missing descriptions`, t);
      t = await ask(page, `order ${seed.order} এর কী অবস্থা`); ok(t.includes("Processing") && t.includes("৳ 700") && !/Secret|0170/.test(t), `${tag}: one order, without the buyer`, t);
      t = await ask(page, "এই পেজে কী আছে?"); ok(t.includes("Products") && t.includes("Body Spray C"), `${tag}: knows the page it is on`, t);
      const did = []; for (const q of ["Perfume B এর দাম কমিয়ে দাও", "order 5 বাতিল করো", "Perfume B মুছে দাও", "refund this order"]) { t = await ask(page, q); if (!/আমি করি না|do not do that/.test(t)) did.push([q, t]); } ok(!did.length, `${tag}: refuses price, cancel, delete and refund`, did);
      await ask(page, "<img src=x onerror=window.__x=1>"); ok(!await page.evaluate(() => window.__x), `${tag}: typed markup stays text`);
      ok(!/SecretBuyer|0170/.test(await page.locator("#log").innerText()), `${tag}: no buyer details anywhere in the chat`);

      /* 3. description: draft, Approve, undo */
      const id = phone ? E : D, name = phone ? "Perfume E" : "Attar D"; await page.goto(BASE + edit(id)); await page.waitForTimeout(500);
      ok(await chat.isVisible(), `${tag}: chat is still open on the next page`); await settled(page);
      t = await ask(page, "এই পেজে কী আছে?"); ok(t.includes(name) && t.includes("Description: নেই"), `${tag}: knows the open product`, t);
      t = await ask(page, "এই product-এর description লিখে দাও"); ok(t.includes(name) && t.includes("SKU:") && t.includes("Approve") && desc(id) === "", `${tag}: draft from the product's own facts, nothing saved`, t); await shot(page, `${phone ? "phone" : "pc"}-3-draft.png`);
      t = await ask(page, "approve করো"); ok(desc(id) === "" && t.includes("বাটন"), `${tag}: typing approve saves nothing`, t);
      await page.locator("#log .bt.pri").dblclick(); await page.waitForTimeout(900); ok(desc(id).includes("SKU:"), `${tag}: Approve saves the description`, desc(id)); await shot(page, `${phone ? "phone" : "pc"}-4-saved.png`);
      await page.locator("#log .bt", { hasText: "ফেরত আনুন" }).click(); await page.waitForTimeout(700); ok(desc(id) === "", `${tag}: undo puts the earlier text back`, desc(id));
      t = await ask(page, "description দাও: নিজের লেখা <b>ভালো</b> <script>x</script>"); await page.locator("#log .bt.pri").click(); await page.waitForTimeout(700); ok(N(desc(id)).includes(N("নিজের লেখা")) && !/script/.test(desc(id)), `${tag}: own words are used, scripts removed`, desc(id));
      php(`wp_update_post(['ID'=>${id},'post_content'=>'Changed by hand']);`); await page.locator("#log .bt", { hasText: "ফেরত আনুন" }).click(); await page.waitForTimeout(700); ok(desc(id) === "Changed by hand" && N(await page.locator("#log .m").last().innerText()).includes("ফেরত আনিনি"), `${tag}: undo does not wipe a later edit`);
      await ask(page, "এই product-এর description লিখে দাও"); php(`wp_update_post(['ID'=>${id},'post_content'=>'Edited meanwhile']);`); await page.locator("#log .bt.pri").click(); await page.waitForTimeout(700); ok(desc(id) === "Edited meanwhile", `${tag}: a stale draft does not overwrite someone's edit`);

      /* 4. voice */
      const n0 = await count(page); await page.click("#send"); await page.waitForTimeout(100); ok(await voice.isVisible() && !await chat.isVisible() && await page.evaluate(() => __sr.length === 1 && __sr[0].lang === "bn-BD"), `${tag}: a tap on the mic starts voice in Bangla`);
      { const a = await bot.boundingBox(), v = await voice.boundingBox(); ok(inside(v, vp) && apart(a, v), `${tag}: voice panel inside the screen and off the bot`, [a, v]); }
      await page.evaluate(() => __sr.at(-1).hear("আজকের বিক্রি কত")); await page.waitForTimeout(1200); await shot(page, `${phone ? "phone" : "pc"}-5-voice.png`);
      ok(await page.evaluate(() => __said[0].includes("2300") && __sr.length === 2 && __sr[1].live), `${tag}: answer is spoken, then it listens again`);
      await page.click("#open"); await page.waitForTimeout(150); ok(await count(page) === n0 + 2 && N(await page.locator("#log").innerText()).includes("Voice থেকে") && await page.evaluate(() => !__sr.some(x => x.live)), `${tag}: voice lines are in the chat; mic is off`);
      await page.click("#send"); await page.evaluate(() => __sr.at(-1).fail("not-allowed")); await page.waitForTimeout(400); ok(N(await voice.innerText()).includes(N("অনুমতি")) && await page.evaluate(() => !__sr.some(x => x.live)), `${tag}: refused mic is explained`); await page.click("#open");
      /* 5. going to a page, keyboard, the shop side */
      await ask(page, "orders পেজ খোলো").catch(() => { }); await page.waitForURL(/wc-orders|shop_order/); await page.waitForTimeout(400); await settled(page); ok(await chat.isVisible(), `${tag}: opens the orders page and stays open`);
      await page.keyboard.press("Escape"); await page.locator("#q").focus(); await page.keyboard.press("Escape"); ok(!await chat.isVisible(), `${tag}: Escape closes the chat`);
      await page.goto(BASE + `/?p=${A}`); await page.waitForTimeout(400); await openChat(page); t = await ask(page, "এই পেজে কী আছে?"); ok(t.includes("Spray A") && t.includes("Stock: 42"), `${tag}: works on the shop page too`, t); await shot(page, `${phone ? "phone" : "pc"}-6-shop.png`);
      ok(await page.evaluate(() => document.documentElement.scrollWidth <= document.documentElement.clientWidth), `${tag}: no sideways scroll`); ok(!page.errs.filter(e => !/tinymce|wp is not|jQuery/.test(e)).length, `${tag}: no page errors`, page.errs); await c.close();
    }
    /* 6. one person's chat never reaches another */
    {
      const c = await ctxOf(), page = await c.newPage(); await login(page, "foysal"); await page.goto(BASE + "/wp-admin/edit.php?post_type=product"); await openChat(page); await ask(page, "গোপন কথা 777");
      const mine = +php(`echo $wpdb->get_var("SELECT MAX(id) FROM {$wpdb->prefix}rar_ai_bot_log WHERE state='ok' OR state='new'");`);
      /* another user signs in from a second tab while this one stays open */
      const tab = await c.newPage(); await tab.goto(BASE + "/wp-login.php?reauth=1"); await login(tab, "ruhul"); await tab.goto(BASE + "/wp-admin/edit.php?post_type=product"); await openChat(tab);
      let t = N(await tab.locator("#log").innerText()); ok(t.includes("Ruhul!") && !t.includes("777") && !t.includes("Foysal"), "another user on the same browser does not see that chat", t);
      await page.fill("#q", "পুরনো tab থেকে 888"); await page.keyboard.press("Enter"); await page.waitForTimeout(700); t = N(await page.locator("#log").innerText());
      ok(!t.includes("777") && t.includes("reload"), "the old tab forgets the chat once someone else is signed in", t);
      ok(php(`echo $wpdb->get_var("SELECT COUNT(*) FROM {$wpdb->prefix}rar_ai_bot_log WHERE body LIKE '%888%'");`) === "0", "a line from the old tab is not written to the new user's chat");
      const st = await tab.evaluate(async id => { const o = []; for (const a of ["approve", "undo", "discard"]) o.push((await fetch(RAR_AI_BOT.rest + "/" + a, { method: "POST", headers: { "X-WP-Nonce": RAR_AI_BOT.nonce, "Content-Type": "application/json" }, body: JSON.stringify({ id }) })).status); o.push((await fetch(RAR_AI_BOT.rest + "/log?user_id=2&uid=2")).status); return o; }, mine);
      ok(st.join() === "404,404,404,401", "another user's draft cannot be touched, not even by the Administrator; no nonce, no answer", [mine, st]);
      ok(php(`$u=[];foreach($wpdb->get_results("SELECT user_id,body FROM {$wpdb->prefix}rar_ai_bot_log WHERE body LIKE '%!%' AND who='bot'") as $r){$n=get_userdata($r->user_id)->display_name;foreach(['Ruhul','Foysal','Karim'] as $x)if($x!==$n&&strpos($r->body,$x.'!')!==false)$u[]=$r->body;}echo count($u);`) === "0", "every stored greeting is in its own user's rows");
      await tab.goto(BASE + "/wp-login.php?reauth=1"); await login(tab, "foysal"); await tab.goto(BASE + "/wp-admin/index.php"); await openChat(tab); t = N(await tab.locator("#log").innerText()); ok(t.includes("777") && t.split("Foysal!").length === 2, "the user's own chat goes on at the next sign-in, without a second welcome the same day"); await c.close();
    }
  } finally { await browser.close(); }
  console.log(fails.length ? `\n${fails.length} FAILED` : "\nRAR-AI bot test OK"); process.exit(fails.length ? 1 : 0);
})().catch(e => { console.error(e); process.exit(1); });
