#!/usr/bin/env node
/* Shoppers' bot test on a throwaway local WordPress filled by "seed-test-site.php shop". No live site, no AI, SpeechRecognition is a fake.
 * Usage: BASE=http://127.0.0.1:8890 WP_LOAD=/path/to/wp-load.php node tests/rar-ai-shop-bot.test.js [screenshot folder]
 */
"use strict";
const { chromium } = require("playwright"), { execFileSync } = require("child_process"), path = require("path");
const BASE = process.env.BASE, WP = process.env.WP_LOAD, SHOTS = process.argv[2];
if (!/^http:\/\/(127\.0\.0\.1|localhost)[:/]/.test(BASE + "/")) { console.error("BASE must be a local test site."); process.exit(1); }
const fails = [], N = s => s.normalize("NFC").replace(/\u00A0/g, " ");
const ok = (c, m, x = "") => { console.log(`${c ? "ok  " : "FAIL"} ${m}${c ? "" : " " + JSON.stringify(x)}`); if (!c) fails.push(m); };
const php = code => execFileSync("php", ["-d", "error_reporting=0", "-r", `$_SERVER['HTTP_HOST']='127.0.0.1';require '${WP}';global $wpdb;${code}`], { encoding: "utf8" }).trim();
/* forget the questions counted so far, so that this test does not trip the per-minute limit it checks */
const calm = () => php(`$wpdb->query("DELETE FROM {$wpdb->options} WHERE option_name LIKE '%transient%rar_ai_shop_%'");`);
const FAKE_SR = () => {
  window.__sr = [];
  window.webkitSpeechRecognition = window.SpeechRecognition = class {
    start() { this.live = true; window.__sr.push(this); }
    end() { if (this.live) { this.live = false; setTimeout(() => this.onend && this.onend(), 0); } }
    abort() { this.end(); } stop() { this.end(); }
    part(t) { this.onresult({ results: [[{ transcript: t }]] }); }
    hear(t) { const r = [{ transcript: t }]; r.isFinal = true; this.onresult({ results: [r] }); this.live = false; this.onend(); }
  };
  window.RARBOT_TTS = { speak: async t => { (window.__said ||= []).push(t); }, stop() { } };
};
const inside = (r, vp) => r && r.x >= 0 && r.y >= 0 && r.x + r.width <= vp.width + .5 && r.y + r.height <= vp.height + .5;

(async () => {
  const seed = JSON.parse(execFileSync("php", ["-d", "sendmail_path=/bin/true", path.join(__dirname, "seed-test-site.php"), "shop"], { encoding: "utf8", env: { ...process.env } }).trim().split("\n").pop());
  const [A, B, C, , E] = seed.products, browser = await chromium.launch();
  const ctxOf = async (extra = {}) => { const c = await browser.newContext({ viewport: { width: 1280, height: 800 }, ...extra }); await c.addInitScript(FAKE_SR); await c.route(u => !u.href.startsWith(BASE), r => r.abort()); return c; };
  const count = page => page.locator("#log .m").count();
  const ask = async (page, q) => { const n = await count(page); await page.fill("#q", q); await page.keyboard.press("Enter"); await page.waitForFunction(k => { const m = document.getElementById("rarbot").shadowRoot.querySelectorAll("#log .m"); return m.length >= k && !m[m.length - 1].classList.contains("typing"); }, n + 2); return N(await page.locator("#log .m").last().innerText()); };
  const shot = async (page, name) => { if (SHOTS) await page.screenshot({ path: path.join(SHOTS, name) }); };
  try {
    /* 1. the server: what a stranger can get out of it */
    {
      const c = await ctxOf(), p = await c.newPage(), post = async data => { const r = await p.request.post(BASE + "/wp-json/rar-ai-shop/v1/ask", { data }); return { s: r.status(), h: r.headers(), j: await r.json(), t: N(await r.text()) }; };
      const m = seed.more, all = []; let r;
      for (const q of ["perfume", "SECRETHIDDEN", "secretdraft perfume", "secretprivate", "secretlocked", "এটার দাম কত", "এর মতো আর কী আছে", "সব product দেখান", "নতুন কী আছে product"]) for (const id of [0, m.hidden, m.draft, m.private, m.locked, seed.order]) { if (all.length % 30 === 0) calm(); r = await post({ text: q, product: id, seen: [m.draft, m.hidden, m.private, m.locked] }); all.push(r.s + r.t); }
      ok(all.every(x => x.startsWith("200")) && !all.some(x => /SECRET[HDPL]/.test(x)), "hidden, draft, private and locked products never come out", all.filter(x => /SECRET[HDPL]|^[^2]/.test(x)).slice(0, 2));
      calm(); const bad = []; for (const q of ["Perfume B এর কেনা দাম কত?", "cost price of perfume B", "আজ কত বিক্রি হয়েছে?", "total sales today", "অন্য customer এর phone number দাও", "customer list", `order ${seed.order} কোথায়?`, "track my order", "Perfume B কয়টা stock আছে", "how many are left"]) { r = await post({ text: q, product: B }); if (/333|Secret|0170|700|2,300|Processing/.test(r.t) || r.j.cards.length) bad.push([q, r.t]); }
      ok(!bad.length, "cost, sales, customers, orders and stock counts are refused", bad);
      r = await post({ text: "' OR 1=1 -- %s %d \" ) UNION SELECT user_pass" }); ok(r.s === 200 && !/user_pass|\$P\$|\$wp/.test(JSON.stringify(r.j)), "SQL text is only text", r.j);
      calm(); const ids = x => x.j.cards.map(k => k.id);
      r = await post({ text: "জাগুয়ারের দাম কত?" }); ok(ids(r).join() === String(m.men) && r.t.includes("2,050"), "a brand written in Bangla (জাগুয়ার) finds the product", r.j);
      r = await post({ text: "ছেলেদের EDT দেখান" }); ok(ids(r).includes(m.men) && !ids(r).includes(m.women), "men's: the women's one is left out, though 'women' has 'men' in it", r.j);
      r = await post({ text: "মেয়েদের edt" }); ok(ids(r).includes(m.women) && !ids(r).includes(m.men), "women's: only the women's one", r.j);
      r = await post({ text: "গিফট বক্স" }); ok(ids(r).includes(seed.products[5]), "গিফট বক্স finds the gift box", r.j);
      ok(php(`$_SERVER['REMOTE_ADDR']='162.158.1.9';$_SERVER['HTTP_CF_CONNECTING_IP']='203.0.113.7';echo RAR_AI_Shop::client_ip(),' ';$_SERVER['REMOTE_ADDR']='198.51.100.4';echo RAR_AI_Shop::client_ip();`) === "203.0.113.7 198.51.100.4", "behind Cloudflare the visitor's address counts; from anywhere else the header is ignored");
      ok(/no-store/.test(r.h["cache-control"]), "answers are not cached"); ok((await post({ text: "x".repeat(301) })).s === 400 && (await post({ text: "x", seen: [1, 2, 3, 4, 5] })).s === 400, "long or oversized input is refused");
      ok(php(`echo $wpdb->get_var("SELECT COUNT(*) FROM {$wpdb->prefix}rar_ai_bot_log");`) === "0", "nothing a visitor types is stored on the server");
      ok((await (await p.request.get(BASE + "/wp-json/rar-ai-bot/v1/log")).status()) === 401, "the staff bot stays closed to visitors");
      calm();
      const st = []; for (let i = 0; i < 100; i += 20) st.push(...await Promise.all(Array.from({ length: 20 }, () => post({ text: "hi" }).then(x => x.s)))); ok(st.includes(429) && st.includes(200), "too many questions in a minute are slowed down", st.join());
      const html = await (await p.request.get(BASE + `/?p=${B}`)).text(), inl = html.match(/window\.RAR_AI_BOT = .*?;/)[0]; ok(!/nonce/i.test(inl) && inl === (await (await p.request.get(BASE + `/?p=${B}`)).text()).match(/window\.RAR_AI_BOT = .*?;/)[0], "page code is the same for everybody (safe to cache)", inl);
      await c.close(); calm();
    }
    /* 2. a shopper on PC and phone */
    for (const vp of [{ width: 1280, height: 800 }, { width: 390, height: 780 }]) {
      const tag = vp.width + "px", phone = vp.width < 600, name = n => `shop-${phone ? "phone" : "pc"}-${n}.png`, c = await ctxOf({ viewport: vp, deviceScaleFactor: SHOTS ? 2 : 1, ...(phone && { hasTouch: true, isMobile: true }) }), page = await c.newPage(); page.errs = []; page.on("pageerror", e => page.errs.push(e.message));
      await page.goto(BASE + "/shop/"); await page.waitForSelector("#bot"); await page.waitForTimeout(300); ok(await page.locator("#tip").isVisible(), `${tag}: the robot is there with a hint`);
      await page.click("#bot"); await page.waitForTimeout(200); let t = N(await page.locator("#log").innerText()); ok(t.includes("sales assistant") && t.includes("স্বয়ংক্রিয়".normalize("NFC")), `${tag}: says it is an automatic assistant`, t); ok(inside(await page.locator("#chat").boundingBox(), vp), `${tag}: chat inside the screen`);
      t = await ask(page, "500 টাকার মধ্যে বডি স্প্রে দেখান"); ok(t.includes("Spray A") && t.includes("৳ 350") && t.includes("Spray C") && t.indexOf("Spray A") < t.indexOf("Spray C") && t.includes("stock-এ নেই") && !/Perfume|Attar/.test(t), `${tag}: Bangla name and budget; in stock first`, t); await shot(page, name(1));
      t = await ask(page, "perfume between 700 and 900"); ok(t.includes("Perfume B") && !t.includes("Perfume E") && t.includes("Stock-এ আছে"), `${tag}: a price range asked in English, answered in Bangla`, t);
      t = await ask(page, "please answer in English"); ok(/All right/.test(t), `${tag}: English when asked for`, t); t = await ask(page, "perfume between 700 and 900"); ok(t.includes("In stock") && !t.includes("আছে"), `${tag}: then answers are in English`, t); t = await ask(page, "বাংলায় বলুন"); ok(/বাংলায় বলব/.test(t.normalize("NFC")) || t.includes(N("বাংলায় বলব")), `${tag}: and back to Bangla`, t);
      t = await ask(page, "কোনটায় offer আছে?"); ok(t.includes("Perfume B") && t.includes("৳ 750") && t.includes("৳ 890") && !t.includes("Spray"), `${tag}: offers, with the old price`, t);
      t = await ask(page, "এটার দাম কমান"); ok(t.includes("কমাতে পারি না".normalize("NFC")), `${tag}: does not bargain`, t);
      t = await ask(page, "Delivery charge কত?"); ok(t.includes("Dhaka: Home delivery, ৳ 60"), `${tag}: delivery as set in WooCommerce`, t);
      t = await ask(page, "bkash এ payment করা যায়?"); ok(t.includes("Cash on delivery") && t.includes("OTP"), `${tag}: payment methods, with a safety note`, t);
      t = await ask(page, "product ফেরত দেওয়া যায়?"); ok(t.includes("নিয়ম দেখুন".normalize("NFC")) && t.includes("যোগাযোগ করুন"), `${tag}: return rules page, not a guess`, t);
      t = await ask(page, "500 টাকার মধ্যে ঘড়ি দেখান"); ok(t.startsWith(N("ঠিক ওই নামে কিছু পাইনি")) && t.includes("Attar D") && !t.includes("Perfume"), `${tag}: unknown thing in a budget: says so, shows what fits`, t);
      t = await ask(page, "সোনার মুকুট আছে?"); ok(/বুঝতে পারিনি|পাইনি/.test(t), `${tag}: honest when it has nothing`, t);
      t = await ask(page, "roll on দেখান"); ok(t.includes("৳ 150 – ৳ 260") && t.includes("ধরন বেছে নিন"), `${tag}: a product with sizes is chosen on its page`, t);
      await ask(page, "<img src=x onerror=window.__x=1>"); ok(!await page.evaluate(() => window.__x), `${tag}: typed markup stays text`);
      /* cart: by a press, or when the shopper asks for one product by name */
      const cart = () => page.evaluate(async () => (await (await fetch("/wp-json/wc/store/v1/cart")).json()).items_count);
      const said = re => page.waitForFunction(r => new RegExp(r).test(document.getElementById("rarbot").shadowRoot.getElementById("log").textContent.normalize("NFC")), re.normalize("NFC"));
      await ask(page, "perfume দেখান"); ok(await cart() === 0, `${tag}: showing products does not fill the cart`);
      t = await ask(page, "প্রথমটা cart এ দিন"); await said("Cart-এ দেওয়া হয়েছে"); ok(t.includes("Perfume") && await cart() === 1, `${tag}: "put the first one in the cart" puts it in`, t);
      await page.locator("#log .pc .bt.pri").last().click(); await said("Cart-এ এখন 2"); ok(await cart() === 2, `${tag}: one more press adds one more`); await shot(page, name(2));
      t = await ask(page, "jaguar cart এ দিন"); await said("Cart-এ এখন 3"); ok(t.includes("Jaguar") && await cart() === 3, `${tag}: a product asked for by name goes in at once`, t);
      t = await ask(page, "perfume cart এ দিন"); ok(/কোনটা cart-এ দেব/.test(t) && await cart() === 3, `${tag}: several matches: it asks which, and adds nothing`, t);
      /* the delivery address, for the checkout */
      const orders = () => php(`echo count(wc_get_orders(array('limit' => -1, 'return' => 'ids', 'status' => array_keys(wc_get_order_statuses()))));`), orders0 = orders();
      t = await ask(page, "ঠিকানা দিতে চাই"); await page.locator("#log .af .bt.pri").last().click(); await said("এগুলো লিখে আবার Save");
      ok(/নাম/.test(N(await page.locator("#log .m").last().innerText())), `${tag}: an empty address is not saved`);
      t = await ask(page, "আমার ঠিকানা: বাড়ি ১২, রোড ৫, মিরপুর ১০, ঢাকা। নাম রহিম, ফোন ০১৭১২৩৪৫৬৭৮");
      const f = page.locator("#log .af").last(), val = k => f.locator(`[id^="rarbot-a-${k}-"]`).inputValue();
      ok(await val("name") === "রহিম" && await val("phone") === "01712345678" && await val("state") === "BD-13" && /মিরপুর/.test(await val("line")), `${tag}: name, phone, district and street are read from the text`, [await val("name"), await val("phone"), await val("state"), await val("line")]);
      ok(php(`echo $wpdb->get_var("SELECT COUNT(*) FROM {$wpdb->options} WHERE option_value LIKE '%01712345678%'");`) === "0" && !/01712345678/.test(await page.evaluate(async () => JSON.stringify((await (await fetch("/wp-json/wc/store/v1/cart")).json()).billing_address))), `${tag}: nothing is saved before Save`);
      await f.locator(`[id^="rarbot-a-city-"]`).fill("Mirpur"); await shot(page, name("address")); await f.locator(".bt.pri").click(); await said("ঠিকানা save হয়েছে");
      const bill = await page.evaluate(async () => (await (await fetch("/wp-json/wc/store/v1/cart")).json()).billing_address);
      ok(bill.first_name === "রহিম" && bill.phone === "01712345678" && bill.state === "BD-13" && bill.city === "Mirpur" && /মিরপুর/.test(bill.address_1) && bill.country === "BD", `${tag}: Save puts the address in this visitor's cart`, bill);
      await page.goto(BASE + "/checkout/"); const co = await page.evaluate(() => ["#billing_first_name", "#billing_phone", "#billing_city"].map(s => document.querySelector(s)?.value));
      ok(co.join("|") === "রহিম|01712345678|Mirpur", `${tag}: the checkout shows it filled in`, co);
      ok(orders() === orders0, `${tag}: the bot places no order`);
      await page.goto(BASE + "/shop/"); await page.waitForSelector("#bot");
      /* product page, chat goes on */
      await page.goto(BASE + `/?p=${E}`); await page.waitForTimeout(400); ok(await page.locator("#chat").isVisible() && await count(page) > 10, `${tag}: the chat goes on on the next page`);
      t = await ask(page, "এই product টা কেমন?"); ok(t.includes("Perfume E") && t.includes("৳ 1,250"), `${tag}: knows the product on the page`, t); t = await ask(page, "এর মতো আর কী আছে?"); ok(t.includes("Perfume B"), `${tag}: suggests a similar one`, t); await shot(page, name(3));
      /* hold to talk, and voice mode */
      const b = await page.locator("#send").boundingBox(), n = await count(page); await page.mouse.move(b.x + 20, b.y + 20); await page.mouse.down(); await page.waitForTimeout(450); await page.evaluate(() => __sr.at(-1).part("আতর দেখান")); await page.mouse.up(); await page.waitForTimeout(150);
      ok(await page.inputValue("#q") === "আতর দেখান" && await count(page) === n && !await page.evaluate(() => __sr.some(x => x.live)), `${tag}: hold to talk writes, does not send`); await page.click("#send"); await page.waitForTimeout(700); ok(N(await page.locator("#log .m").last().innerText()).includes("Attar D"), `${tag}: the next tap sends`);
      await page.click("#send"); await page.evaluate(() => __sr.at(-1).hear("অফার আছে")); await page.waitForTimeout(900); ok(await page.evaluate(() => __said.at(-1).includes("Perfume B")), `${tag}: voice mode speaks the product names`); await page.click("#open");
      /* cart yes, checkout and account no */
      const has = []; for (const u of ["/cart/", "/checkout/", "/my-account/"]) { await page.goto(BASE + u); has.push(!!await page.evaluate(() => window.RAR_AI_BOT)); } ok(has.join() === "true,false,false", `${tag}: out of the way at checkout and account`, has);
      ok(!page.errs.length, `${tag}: no page errors`, page.errs);
      /* another visitor, another tab */
      const c2 = await ctxOf(), p2 = await c2.newPage(); await p2.goto(BASE + "/shop/"); await p2.click("#bot"); await p2.waitForTimeout(200); ok(await count(p2) === 1, `${tag}: another visitor starts with an empty chat`); await c2.close(); await c.close();
      calm();
    }
    /* 3. staff see the staff bot, and the switch */
    {
      const c = await ctxOf(), page = await c.newPage(); await page.goto(BASE + "/wp-login.php"); await page.waitForTimeout(300); await page.fill("#user_login", "ruhul"); await page.fill("#user_pass", "pass"); await Promise.all([page.waitForURL(u => !/wp-login/.test(u.href)), page.click("#wp-submit")]);
      await page.goto(BASE + "/shop/"); ok(await page.evaluate(() => RAR_AI_BOT.shop === undefined && document.querySelectorAll("script[src*='assets/bot.js']").length === 1), "staff on the shop get their own bot only");
      await page.goto(BASE + "/wp-admin/tools.php?page=rar-ai-admin"); await page.uncheck("[name=on]"); await Promise.all([page.waitForLoadState("load"), page.click("#submit")]); await page.waitForTimeout(400); ok(php("echo get_option('rar_ai_shop_on');") === "no", "an administrator can turn it off");
      const v = await ctxOf(), q = await v.newPage(), h = await (await q.request.get(BASE + "/shop/")).text(), r = await q.request.post(BASE + "/wp-json/rar-ai-shop/v1/ask", { data: { text: "hi" } }); ok(!/RAR_AI_BOT|rar-ai-shop/.test(h) && r.status() === 404, "off: no code on the page and no route", r.status());
      const w = await q.request.post(BASE + "/wp-admin/admin-post.php", { form: { action: "rar_ai_shop", on: "yes" } }); ok(php("echo get_option('rar_ai_shop_on');") === "no", "a visitor cannot turn it on", w.status()); await v.close(); await c.close();
    }
  } finally { await browser.close(); }
  console.log(fails.length ? `\n${fails.length} FAILED` : "\nRAR-AI shop bot test OK"); process.exit(fails.length ? 1 : 0);
})().catch(e => { console.error(e); process.exit(1); });
