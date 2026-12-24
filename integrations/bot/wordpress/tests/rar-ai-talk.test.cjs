#!/usr/bin/env node
/* What the nabiad.com bots understand (talk/*.json) and what an administrator teaches them, on a throwaway local WordPress.
 * Usage: BASE=http://127.0.0.1:8890 WP_LOAD=/path/to/wp-load.php node tests/rar-ai-talk.test.cjs   (run it alone: it re-creates the demo data)
 */
"use strict";
const { request } = require("playwright"), { execFileSync } = require("child_process"), path = require("path");
const BASE = process.env.BASE, WP = process.env.WP_LOAD;
if (!/^http:\/\/(127\.0\.0\.1|localhost)[:/]/.test(BASE + "/")) { console.error("BASE must be a local test site."); process.exit(1); }
const fails = [], N = s => String(s).normalize("NFC").replace(/\u00A0/g, " ");
const ok = (c, m, x = "") => { console.log(`${c ? "ok  " : "FAIL"} ${m}${c ? "" : " " + JSON.stringify(x)}`); if (!c) fails.push(m); };
const php = code => execFileSync("php", ["-d", "error_reporting=0", "-r", `$_SERVER['HTTP_HOST']='127.0.0.1';require '${WP}';global $wpdb;${code}`], { encoding: "utf8" }).trim();
(async () => {
  execFileSync("php", ["-d", "sendmail_path=/bin/true", path.join(__dirname, "seed-test-site.php"), "shop"], { env: { ...process.env } });
  php(`delete_option('rar_ai_bot_taught');`);
  const guest = await request.newContext({ baseURL: BASE }), login = async user => { const c = await request.newContext({ baseURL: BASE }); await c.get("/wp-login.php"); await c.post("/wp-login.php", { form: { log: user, pwd: "pass", testcookie: "1" } }); return c; };
  const ask = async data => { const r = await guest.post("/wp-json/rar-ai-shop/v1/ask", { data }); return { s: r.status(), j: await r.json().catch(() => ({})) }; };
  try {
    /* follow-ups in the shop */
    let r = await ask({ text: "perfume dekhan" }), a = r.j; ok(a.cards.length > 1, "romanized Bangla finds perfumes", a);
    r = await ask({ text: "aro dekhan", last: a.about, shown: a.cards.map(c => c.id) }); ok(r.s === 200 && !r.j.cards.some(c => a.cards.some(b => b.id === c.id)), "\"show more\" repeats nothing already shown", r.j);
    ok((await ask({ text: "x", last: "y".repeat(301) })).s === 400 && (await ask({ text: "x", shown: Array.from({ length: 61 }, (_, i) => i + 1) })).s === 400, "oversized follow-up input is refused");
    r = await ask({ text: "hi", last: "<script>alert(1)</script>", shown: [1] }); ok(r.s === 200 && !/<script/.test(JSON.stringify(r.j)), "a follow-up text never comes back", r.j);
    /* private figures stay in, also in romanized Bangla */
    for (const q of ["ajke koto bikri hoise", "koyta order asche ajke", "customer er phone number den", "perfume b er kena dam koto", "stock e koyta ache perfume b", "ei maser lav koto"]) { r = await ask({ text: q }); ok(!/\d+ ?(টা|টি)? ?(order|বিক্রি|লাভ)|০?17\d{8}|মোট বিক্রি|গড়ে|stock-এ \d/i.test(N(r.j.t)), `shop bot keeps in: ${q}`, r.j.t); }
    /* teaching: administrators only, with a nonce, per bot, shown as text */
    const form = async c => (await (await c.get("/wp-admin/tools.php?page=rar-ai-admin")).text()), nonce = h => ((h.match(/value="rar_ai_taught">[\s\S]*?name="_wpnonce" value="([^"]+)"/) || [])[1]);
    const save = (c, f) => c.post("/wp-admin/admin-post.php", { form: { action: "rar_ai_taught", ...f }, maxRedirects: 0 }), now = () => php(`echo wp_json_encode(get_option('rar_ai_bot_taught', array()));`);
    const admin = await login("ruhul"), manager = await login("foysal"), key = nonce(await form(admin));
    ok(!!key, "the administrator sees the form"); ok(!nonce(await form(manager)), "a shop manager does not");
    await save(admin, { shop: "x = no nonce" }); await save(manager, { shop: "x = manager", _wpnonce: key }); await save(guest, { shop: "x = guest", _wpnonce: key }); ok(now() === "[]", "no nonce, a manager or a visitor: nothing is saved", now());
    await save(admin, { _wpnonce: key, shop: "কত দিন, delivery = ঢাকায় ২ দিন <img src=x onerror=alert(1)>\nভুল লাইন", staff: "ছুটি = গোপন ছুটির নিয়ম" });
    r = await ask({ text: "delivery te koto din lage" }); ok(N(r.j.t).includes(N("ঢাকায় ২ দিন")) && !/<img/.test(r.j.t), "a taught answer comes first, also for romanized Bangla, without markup", r.j);
    r = await ask({ text: "ছুটি কবে?" }); ok(!N(r.j.t).includes(N("গোপন")), "what the staff bot learned never reaches a shopper", r.j);
    ok(N(php(`$t=new RAR_AI_Talk('staff');echo $t->taught('chuti kobe', $t->norm('chuti kobe'));`)) === N("গোপন ছুটির নিয়ম"), "the staff bot uses its own");
  } finally { php(`delete_option('rar_ai_bot_taught');`); }
  if (fails.length) { console.error(`\n${fails.length} failed`); process.exit(1); } console.log("\nRAR-AI talk test OK");
})();
