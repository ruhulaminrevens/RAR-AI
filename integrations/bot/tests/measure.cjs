#!/usr/bin/env node
/* Asks a bot every question in questions.cjs and counts the good answers.
     node measure.cjs finance <nabiad clone>              demo mode, no network
     BASE=… WP_LOAD=… node measure.cjs shop|staff         throwaway local WordPress (see ../README.md)
   A second file with the same shape can be given with --set FILE. */
"use strict";
const path = require("path"), { execFileSync } = require("child_process"), { writeFileSync, mkdtempSync } = require("fs"), { tmpdir } = require("os");
const [who, clone] = process.argv.slice(2), at = process.argv.indexOf("--set"), Q = require(at > 0 ? path.resolve(process.argv[at + 1]) : "./questions.cjs"), rows = Q[who];
if (!rows) { console.error("finance, shop or staff"); process.exit(2); }
const N = s => String(s ?? "").normalize("NFC").replace(/\u00A0/g, " ");
async function finance() {
  const { chromium } = require("playwright"), { serve } = require(path.resolve(clone, "tests/ui/ui-smoke-test.js")), srv = await serve(), b = await chromium.launch();
  const src = require("fs").readFileSync(path.resolve(clone, "tests/ui/rarbot-test.js"), "utf8"), seed = src.slice(src.indexOf("const SEED = ") + 13, src.indexOf("const FAKE_SR")).trim().replace(/;$/, "");
  try {
    const p = await (await b.newContext({ serviceWorkers: "block" })).newPage(); await p.route(/fonts\./, r => r.abort()); await p.addInitScript(`(${seed})()`);
    await p.goto(`http://127.0.0.1:${srv.address().port}/`); await p.waitForSelector("[data-demo]"); await p.evaluate(() => localStorage.setItem(WN_KEY, RELEASE_NOTES[0].v)); await p.click("[data-demo^=admin]"); await p.waitForFunction(() => window.RarBot && document.querySelector("#rarbot") && !document.querySelector("#rarbot").hidden); await p.locator("#bot").click(); await p.waitForTimeout(500);
    const out = []; for (const [q] of rows) { const n = await p.locator("#log .m").count(); await p.fill("#q", q); await p.keyboard.press("Enter"); await p.waitForFunction(k => { const m = document.getElementById("rarbot").shadowRoot.querySelectorAll("#log .m"); return m.length >= k && !m[m.length - 1].classList.contains("typing"); }, Math.min(n + 2, 100)); await p.waitForTimeout(60); out.push(await p.locator("#log .m:not(.me)").last().innerText()); }
    return out;
  } finally { await b.close(); srv.close(); }
}
/* in PHP directly: the same classes the routes call, one after another, with what the browser would send back */
function wordpress() {
  if (!/^http:\/\/(127\.0\.0\.1|localhost)[:/]/.test(process.env.BASE + "/")) throw new Error("BASE must be a local test site");
  execFileSync("php", ["-d", "sendmail_path=/bin/true", path.join(__dirname, "../wordpress/tests/seed-test-site.php"), ...(who === "shop" ? ["shop"] : [])], { env: process.env });
  const f = path.join(mkdtempSync(path.join(tmpdir(), "bot-")), "q.php");
  writeFileSync(f, `<?php $_SERVER['HTTP_HOST']='127.0.0.1';$_SERVER['REMOTE_ADDR']='127.0.0.1';require getenv('WP_LOAD');$qs=json_decode(file_get_contents('php://stdin'),true);$out=array();
if('shop'===$argv[1]){$seen=array();$last='';$lang='bn';add_filter('rar_ai_shop_per_minute',function(){return 100000;});foreach($qs as $q){if(empty($q[2])){$seen=array();$last='';}$r=new WP_REST_Request('POST');$r->set_param('text',$q[0]);$r->set_param('product',0);$r->set_param('seen',$seen);$r->set_param('last',$last);$r->set_param('lang','bn');$j=RAR_AI_Shop::ask($r)->get_data();if($j['cards'])$seen=array_column($j['cards'],'id');$last=isset($j['about'])?$j['about']:$q[0];$out[]=$j['t'].implode("\\n",array_map(function($c){return ' ['.$c['name'].' '.$c['price'].']';},$j['cards'])).implode(' ',array_map(function($l){return ' <'.$l['label'].'>';},$j['links']));}}
else{wp_set_current_user(get_user_by('login','ruhul')->ID);foreach($qs as $q){if(empty($q[2]))RAR_AI_Bot_Store::clear();$r=new WP_REST_Request('POST');foreach(array('text'=>$q[0],'voice'=>false,'title'=>'','product'=>0,'order'=>0) as $k=>$v)$r->set_param($k,$v);$j=RAR_AI_Bot::ask($r)->get_data();$out[]=$j['log'][1]['t'];}}
echo "\\n@@".json_encode($out);`);
  return JSON.parse(execFileSync("php", ["-d", "error_reporting=0", f, who], { input: JSON.stringify(rows), encoding: "utf8", env: process.env, maxBuffer: 1e8 }).split("\n@@").pop());
}
(async () => {
  const out = (who === "finance" ? await finance() : wordpress()).map(N); let good = 0;
  rows.forEach(([q, want], i) => { const miss = new RegExp(N(Q.NOT), "i").test(out[i]), ok = want === null ? miss : !miss && new RegExp(N(want), "i").test(out[i]); good += ok; if (!ok || process.argv.includes("-v")) console.log((ok ? "ok   " : "MISS ") + q + "  →  " + out[i].replace(/\n/g, " / ").slice(0, process.argv.includes("-v") ? 400 : 170)); });
  console.log(`${who}: ${good} of ${rows.length} answered well (${Math.round(100 * good / rows.length)}%)`); if (good < rows.length) process.exitCode = 1;
})().catch(e => { console.error(e); process.exit(2); });
