#!/usr/bin/env node
/* The staff bot inside the /staff app (RAR Woo Stock & Order), on a throwaway local WordPress. A stand-in for that app
 * (tests/stubs/rar-wso-stub.php) is copied into mu-plugins for the run and removed afterwards.
 * Usage: BASE=http://127.0.0.1:8890 WP_LOAD=/path/to/wp-load.php node tests/rar-ai-staff-app.test.js [screenshot folder]
 */
"use strict";
const { chromium } = require("playwright"), { execFileSync } = require("child_process"), path = require("path"), fs = require("fs");
const BASE = process.env.BASE, WP = process.env.WP_LOAD, SHOTS = process.argv[2];
if (!/^http:\/\/(127\.0\.0\.1|localhost)[:/]/.test(BASE + "/")) { console.error("BASE must be a local test site."); process.exit(1); }
const fails = [], N = s => s.normalize("NFC").replace(/\u00A0/g, " ");
const ok = (c, m, x = "") => { console.log(`${c ? "ok  " : "FAIL"} ${m}${c ? "" : " " + JSON.stringify(x)}`); if (!c) fails.push(m); };
const php = code => execFileSync("php", ["-d", "error_reporting=0", "-r", `$_SERVER['HTTP_HOST']='127.0.0.1';require '${WP}';global $wpdb;${code}`], { encoding: "utf8" }).trim();
const MU = path.join(path.dirname(WP), "wp-content", "mu-plugins"), STUB = path.join(MU, "rar-wso-stub.php");

(async () => {
  execFileSync("php", ["-d", "sendmail_path=/bin/true", path.join(__dirname, "seed-test-site.php"), "shop"], { encoding: "utf8" });
  fs.mkdirSync(MU, { recursive: true }); fs.copyFileSync(path.join(__dirname, "stubs", "rar-wso-stub.php"), STUB);
  php(`do_action('init'); flush_rewrite_rules(); $u=get_user_by('login','helper'); wp_insert_user(array_filter(array('ID'=>$u?$u->ID:0,'user_login'=>'helper','user_pass'=>$u?wp_hash_password('pass'):'pass','user_email'=>'helper@example.test','display_name'=>'Helper','role'=>'rar_wso_staff')));`);
  const browser = await chromium.launch();
  const ctxOf = async (vp = { width: 1280, height: 800 }) => { const c = await browser.newContext({ viewport: vp }); await c.route(u => !u.href.startsWith(BASE), r => r.abort()); return c; };
  const login = async (page, user) => { await page.goto(BASE + "/wp-login.php"); await page.fill("#user_login", user); await page.fill("#user_pass", "pass"); await Promise.all([page.waitForURL(u => !/wp-login/.test(u.href)), page.click("#wp-submit")]); };
  const count = page => page.locator("#log .m").count();
  const ask = async (page, q) => { const n = await count(page); await page.fill("#q", q); await page.keyboard.press("Enter"); await page.waitForFunction(k => { const m = document.getElementById("rarbot").shadowRoot.querySelectorAll("#log .m"); return m.length >= k && !m[m.length - 1].classList.contains("typing"); }, n + 2); return N(await page.locator("#log .m").last().innerText()); };
  try {
    /* 1. the shop manager: the full bot inside /staff, under the app's own strict policy */
    {
      const c = await ctxOf(), page = await c.newPage(), csp = []; page.on("console", m => /Content Security Policy|Content-Security-Policy/.test(m.text()) && csp.push(m.text()));
      await login(page, "foysal"); const res = await page.goto(BASE + "/staff/"); await page.waitForSelector("#bot");
      const h = res.headers(), n = (h["content-security-policy"].match(/'nonce-([^']+)'/) || [])[1];
      ok(await page.locator("#app").isVisible() && await page.evaluate(() => window.RARWSO && window.RAR_AI_BOT && !window.RAR_AI_BOT.limited), "manager: the app works and the full bot is there");
      ok(n && await page.evaluate(k => [...document.querySelectorAll("script[nonce]")].length >= 3 && [...document.scripts].filter(s => /bot\.js|RAR_AI_BOT/.test(s.src + s.textContent)).every(s => s.nonce === k), n), "the bot's script tags carry the app's own nonce");
      ok(await page.evaluate(() => !window.__blocked) && csp.length >= 1, "the app's policy still blocks other inline code", csp);
      ok(/microphone=\(self\)/.test(h["permissions-policy"]) && /camera=\(\)/.test(h["permissions-policy"]), "the microphone is allowed for this site only, the rest stays off", h["permissions-policy"]);
      await page.click("#bot"); await page.waitForTimeout(300); const t = await ask(page, "আজকের বিক্রি কত?"); ok(/order/.test(t), "manager: sales answer as in wp-admin", t);
      if (SHOTS) await page.screenshot({ path: path.join(SHOTS, "staff-app-manager.png") });
      await c.close();
    }
    /* 2. app staff without manager rights: prices and stock only */
    for (const vp of [{ width: 1280, height: 800 }, { width: 390, height: 780 }]) {
      const tag = vp.width + "px", c = await ctxOf(vp), page = await c.newPage(); page.errs = []; page.on("pageerror", e => page.errs.push(e.message));
      await login(page, "helper"); await page.goto(BASE + "/staff/"); await page.waitForSelector("#bot");
      ok(await page.evaluate(() => window.RAR_AI_BOT.limited === true && window.RAR_AI_BOT.name === "Helper"), `${tag}: helper gets the bot, in limited mode, by name`);
      await page.click("#bot"); await page.waitForTimeout(400); let t = N(await page.locator("#log .m").first().innerText());   /* one greeting a day: the second screen size sees the same one above */
      ok(/Helper/.test(t) && !/order/i.test(t) && /stock/.test(t), `${tag}: the greeting names them and gives no order numbers`, t);
      t = await ask(page, "আজকের বিক্রি কত?"); ok(/খোলা নেই/.test(t) && !/৳/.test(t), `${tag}: sales are refused`, t);
      t = await ask(page, "order 123 দেখাও"); ok(/খোলা নেই/.test(t), `${tag}: orders are refused`, t);
      t = await ask(page, "Perfume B এর description লিখে দাও"); ok(/খোলা নেই/.test(t), `${tag}: description drafts are refused`, t);
      t = await ask(page, "কোনটার stock শেষ?"); ok(/Spray C/.test(t), `${tag}: stock answers work`, t);
      t = await ask(page, "Perfume B এর দাম কত?"); ok(/750/.test(t) && /Stock: 2/.test(t) && !/Description/.test(t), `${tag}: a product's price and stock, without the description line`, t);
      t = await ask(page, "SECRET দাম কত?"); ok(!/SECRETDRAFT|SECRETPRIVATE/.test(t), `${tag}: draft and private products stay hidden`, t);
      if (SHOTS) await page.screenshot({ path: path.join(SHOTS, `staff-app-helper-${vp.width}.png`) });
      ok(!page.errs.length, `${tag}: no page errors`, page.errs);
      const r = await page.evaluate(async () => (await fetch(RAR_AI_BOT.rest + "/approve", { method: "POST", headers: { "X-WP-Nonce": RAR_AI_BOT.nonce, "Content-Type": "application/json" }, body: JSON.stringify({ id: 1 }) })).status);
      ok(r === 403, `${tag}: helper cannot approve drafts`, r);
      await page.goto(BASE + "/"); ok(await page.evaluate(() => !window.RAR_AI_BOT || window.RAR_AI_BOT.shop === true), `${tag}: on the shop pages helper does not get the staff bot`);
      await c.close();
    }
    /* 3. a shopper at /staff gets nothing */
    {
      const c = await ctxOf(), page = await c.newPage(); await login(page, "buyer"); const res = await page.goto(BASE + "/staff/");
      ok(res.status() === 403 && await page.evaluate(() => !window.RAR_AI_BOT) && !/microphone=\(self\)/.test(res.headers()["permissions-policy"]), "a shopper at /staff: no bot, nothing changed");
      const g = await (await c.newPage()).request.get(BASE + "/staff/", { headers: { Cookie: "" } }); await c.close();
      const v = await ctxOf(), q = await v.newPage(), r = await q.goto(BASE + "/staff/"); ok(!/RAR_AI_BOT/.test(await r.text()), "signed out at /staff: no bot"); await v.close();
    }
  } catch (e) { ok(false, "test crashed", e.stack); }
  finally {
    await browser.close(); fs.rmSync(STUB, { force: true }); php(`flush_rewrite_rules(); $u=get_user_by('login','helper'); if($u){require_once ABSPATH.'wp-admin/includes/user.php'; wp_delete_user($u->ID);} remove_role('rar_wso_staff');`);
    console.log(fails.length ? `\n${fails.length} FAILED` : "\nRAR-AI staff app test OK"); process.exit(fails.length ? 1 : 0);
  }
})();
