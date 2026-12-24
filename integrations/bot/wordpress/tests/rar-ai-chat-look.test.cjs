#!/usr/bin/env node
/* The chat screen (Finance Suite v6.272 look): bubbles, time lines, typing dots, the arrow to the last message, the face in the header,
 * suggestions moved by a mouse, faces asked for in words, the colour choice. Throwaway local WordPress filled by "seed-test-site.php shop".
 * Usage: BASE=http://127.0.0.1:8890 WP_LOAD=/path/to/wp-load.php node tests/rar-ai-chat-look.test.js [screenshot folder]
 */
"use strict";
const { chromium } = require("playwright"), { execFileSync } = require("child_process"), path = require("path");
const BASE = process.env.BASE, WP = process.env.WP_LOAD, SHOTS = process.argv[2];
if (!/^http:\/\/(127\.0\.0\.1|localhost)[:/]/.test(BASE + "/")) { console.error("BASE must be a local test site."); process.exit(1); }
const fails = [], ok = (c, m, x = "") => { console.log(`${c ? "ok  " : "FAIL"} ${m}${c ? "" : " " + JSON.stringify(x)}`); if (!c) fails.push(m); };
const php = code => execFileSync("php", ["-d", "error_reporting=0", "-r", `$_SERVER['HTTP_HOST']='127.0.0.1';require '${WP}';global $wpdb;${code}`], { encoding: "utf8" }).trim();
const calm = () => php(`$wpdb->query("DELETE FROM {$wpdb->options} WHERE option_name LIKE '%transient%rar_ai_shop_%'");`);
const R = fn => `(() => { const r = document.getElementById("rarbot").shadowRoot; return (${fn})(r); })()`;

(async () => {
  execFileSync("php", ["-d", "sendmail_path=/bin/true", path.join(__dirname, "seed-test-site.php"), "shop"], { encoding: "utf8", env: { ...process.env } });
  const browser = await chromium.launch();
  try {
    for (const [tag, vp, extra] of [["PC", { width: 1280, height: 800 }, {}], ["390px", { width: 390, height: 780 }, { isMobile: true, hasTouch: true }]]) {
      calm();
      const ctx = await browser.newContext({ viewport: vp, ...extra }); await ctx.route(u => !u.href.startsWith(BASE), r => r.abort());
      const page = await ctx.newPage(), errs = []; page.on("pageerror", e => errs.push(e.message));
      /* slow answers, so that the typing dots can be seen */
      await page.route(u => /rar-ai-shop\/v1\/ask/.test(u.href), async r => { await new Promise(x => setTimeout(x, 700)); r.continue(); });
      await page.goto(BASE + "/shop/"); await page.waitForSelector("#bot");
      ok(await page.evaluate(R(r => r.querySelector("#bot .face").dataset.k)) === "smile", `${tag}: the robot smiles`);
      tag === "PC" ? await page.click("#bot") : await page.tap("#bot");
      await page.waitForSelector("#log .m");
      ok(await page.evaluate(R(r => r.querySelector("#av .face")?.dataset.k)) === "wink", `${tag}: the header shows the bot's face, winking hello`);
      ok(await page.evaluate(R(r => !r.querySelector("#log .m.new"))), `${tag}: what is already there does not move when the chat opens`);
      ok(await page.evaluate(R(r => r.querySelectorAll("#log .tm").length === 1 && /আজ/.test(r.querySelector("#log .tm").textContent))), `${tag}: the time stands in the middle`);
      const ask = async q => { const n = await page.locator("#log .m:not(.typing)").count(); await page.fill("#q", q); await page.keyboard.press("Enter"); return n; };
      await page.evaluate(R(r => { window.__new = 0; new MutationObserver(l => l.forEach(x => x.addedNodes.forEach(n => { if (n.classList?.contains("new")) window.__new++; }))).observe(r.getElementById("log"), { childList: true }); }));
      const n0 = await ask("500 টাকার মধ্যে দেখান");
      await page.waitForSelector("#log .m.typing .dot3");
      ok(true, `${tag}: typing dots while the bot works`);
      ok(await page.evaluate(R(r => r.querySelector("#bot .face").dataset.k)) === "think", `${tag}: the face thinks meanwhile`);
      await page.waitForFunction(k => { const m = document.getElementById("rarbot").shadowRoot.querySelectorAll("#log .m"); return m.length >= k && !m[m.length - 1].classList.contains("typing"); }, n0 + 2);
      const me = await page.evaluate(R(r => { const b = [...r.querySelectorAll("#log .m.me .bb")].pop(); return getComputedStyle(b).backgroundColor; }));
      ok(me === "rgb(79, 70, 229)", `${tag}: own messages in a coloured bubble`, me);
      ok(await page.evaluate(() => window.__new) >= 2, `${tag}: new messages move in`);
      ok(await page.evaluate(R(r => r.querySelectorAll("#log .m.end").length >= 2)), `${tag}: the last bubble of a turn has a tail`);
      ok(await page.evaluate(R(r => !!r.querySelector("#log .pc"))), `${tag}: product cards still show`);
      if (SHOTS) { await page.waitForTimeout(900); await page.screenshot({ path: path.join(SHOTS, `look-${tag}.png`) }); }
      /* the glass header and dock: thin border, no ring round the robot, and no message hidden behind them at rest */
      await page.waitForTimeout(700);   /* the last message has moved in */
      const gl = await page.evaluate(R(r => { const q = r.getElementById("q"); q.focus(); const f = getComputedStyle(r.getElementById("f")), hd = getComputedStyle(r.querySelector(".hd")), log = r.getElementById("log"); log.scrollTop = log.scrollHeight; const last = [...log.children].pop().getBoundingClientRect().bottom, dock = r.getElementById("ft").getBoundingClientRect().top; log.scrollTop = 0; const first = log.firstElementChild.getBoundingClientRect().top, head = r.querySelector(".hd").getBoundingClientRect().bottom; log.scrollTop = log.scrollHeight; return { o: f.outlineStyle, b: f.borderTopWidth, g: hd.backdropFilter, end: last <= dock, start: first >= head }; }));
      ok(gl.o === "none" && gl.b === "1px" && /blur/.test(gl.g) && gl.end && gl.start, `${tag}: glass header and text box, a thin border, first and last message in full view`, gl);
      const fit = await page.evaluate(R(r => { const w = e => Math.round(e.getBoundingClientRect().width), c = r.getElementById("chat"); return { hd: c.clientWidth - w(r.querySelector(".hd")), ft: c.clientWidth - w(r.getElementById("ft")), room: r.querySelector(".hd").offsetHeight + r.getElementById("ft").offsetHeight, min: !!r.getElementById("min") }; }));
      ok(fit.hd === 0 && fit.ft === 0 && fit.room <= 146 && !fit.min, `${tag}: header and text box as wide as the window, low, no minimise button`, fit);
      ok(await page.evaluate(R(r => { const b = r.getElementById("bot"); b.focus({ focusVisible: true }); return getComputedStyle(b).outlineStyle; })) === "none", `${tag}: no ring round the robot`);
      /* the arrow to the last message */
      await page.waitForTimeout(1000);   /* the smooth scroll to the answer is over */
      await page.evaluate(R(r => { r.getElementById("log").scrollTop = 0; }));
      await page.waitForTimeout(300);
      ok(await page.locator("#down").isVisible(), `${tag}: an arrow shows when the last message is out of sight`);
      await page.click("#down"); await page.waitForTimeout(900);
      ok(await page.evaluate(R(r => { const l = r.getElementById("log"); return l.scrollHeight - l.scrollTop - l.clientHeight < 80; })) && !await page.locator("#down").isVisible(), `${tag}: the arrow goes to the last message`);
      /* faces asked for in words */
      const n1 = await page.locator("#log .m:not(.typing)").count(); await page.fill("#q", "রাগ দেখাও"); await page.keyboard.press("Enter"); await page.waitForTimeout(300);
      ok(await page.evaluate(R(r => r.querySelector("#bot .face").dataset.k === "angry" && r.querySelector("#av .face").dataset.k === "angry")), `${tag}: "রাগ দেখাও" shows the angry face`);
      ok(await page.locator("#log .m:not(.typing)").count() === n1 + 2 && /রাগ/.test(await page.locator("#log .m").last().innerText()), `${tag}: and says so in the chat`);
      /* colour */
      await page.click("#pal"); await page.waitForSelector("#look:not([hidden])");
      await page.click('#c button[aria-label="সবুজ"]');
      const g = await page.evaluate(R(r => [getComputedStyle(r.getElementById("w")).getPropertyValue("--b2").trim(), localStorage.getItem("rar_ai_bot_look_shop")]));
      ok(g[0] && g[0] !== "" && JSON.parse(g[1]) === "#16a34a", `${tag}: a colour can be picked, and is kept in this browser`, g);
      const f0 = await page.evaluate(R(r => r.querySelector("#p .face").dataset.k)); await page.click("#p");
      ok(await page.evaluate(R(r => r.querySelector("#p .face").dataset.k)) !== f0, `${tag}: the preview shows the other faces`);
      if (SHOTS) await page.screenshot({ path: path.join(SHOTS, `look-colour-${tag}.png`) });
      await page.reload(); await page.waitForSelector("#bot");
      ok(JSON.parse(await page.evaluate(() => localStorage.getItem("rar_ai_bot_look_shop"))) === "#16a34a" && (await page.evaluate(R(r => getComputedStyle(r.getElementById("w")).getPropertyValue("--b2").trim()))) !== "", `${tag}: the colour stays after a reload`);
      await page.evaluate(R(r => r.querySelector('#c button[aria-label="আসল নীল"]').click()));
      ok(await page.evaluate(() => localStorage.getItem("rar_ai_bot_look_shop")) === null, `${tag}: the original blue can be picked back`);
      if (tag === "PC") {
        /* suggestions with the mouse */
        if (!await page.locator("#chat").isVisible()) await page.click("#bot");
        await page.waitForSelector("#chips button");
        await page.evaluate(R(r => { r.getElementById("chips").style.maxWidth = "200px"; }));   /* make sure they do not all fit */
        await page.waitForTimeout(200);
        const before = await page.locator("#log .m").count(), cb = await page.locator("#chips").boundingBox();
        ok(await page.locator("#nr").isVisible(), "PC: an arrow at the end shows more suggestions");
        await page.mouse.move(cb.x + 150, cb.y + cb.height / 2); await page.mouse.down(); await page.mouse.move(cb.x + 90, cb.y + cb.height / 2, { steps: 6 }); await page.mouse.move(cb.x + 20, cb.y + cb.height / 2, { steps: 6 }); await page.mouse.up();
        await page.waitForTimeout(500);
        const sl = await page.evaluate(R(r => r.getElementById("chips").scrollLeft));
        ok(sl > 50, "PC: dragging with the mouse moves the suggestions", sl);
        ok(await page.locator("#log .m").count() === before, "PC: a drag does not send a suggestion");
        await page.evaluate(R(r => { r.getElementById("chips").scrollLeft = 0; })); await page.mouse.move(cb.x + 60, cb.y + cb.height / 2); await page.mouse.wheel(0, 200); await page.waitForTimeout(300);
        ok(await page.evaluate(R(r => r.getElementById("chips").scrollLeft)) > 50, "PC: the wheel moves them too");
        await page.evaluate(R(r => { r.getElementById("chips").scrollLeft = 0; })); await page.waitForTimeout(100); await page.click("#nr"); await page.waitForTimeout(600);
        ok(await page.evaluate(R(r => r.getElementById("chips").scrollLeft)) > 50, "PC: and the arrow");
        /* dragging the robot surprises it */
        const bb = await page.locator("#bot").boundingBox(); await page.mouse.move(bb.x + 30, bb.y + 30); await page.mouse.down(); await page.mouse.move(bb.x - 80, bb.y - 60, { steps: 5 });
        ok(await page.evaluate(R(r => r.querySelector("#bot .face").dataset.k)) === "surprised", "PC: the robot looks surprised while dragged");
        await page.mouse.up();
      }
      ok(!errs.length, `${tag}: no page errors`, errs);
      await ctx.close();
    }
  } finally { await browser.close(); }
  if (fails.length) { console.error(`\n${fails.length} failed`); process.exit(1); }
  console.log("\nRAR-AI chat look test OK");
})().catch(e => { console.error(e); process.exit(1); });
