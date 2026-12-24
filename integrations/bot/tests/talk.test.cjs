#!/usr/bin/env node
/* The Finance bot (JavaScript) and the nabiad.com bots (PHP) must read a sentence the same way: norm() and calc() on every question
   in questions*.cjs and on the cases below. Also the shape of talk/*.json. Needs php on the PATH; no WordPress, no network.
     node integrations/bot/build.mjs && node integrations/bot/tests/talk.test.cjs */
"use strict";
const fs = require("fs"), path = require("path"), { execFileSync } = require("child_process"), dist = path.join(__dirname, "../dist"), fails = [];
const ok = (c, m, x) => { console.log(`${c ? "ok  " : "FAIL"} ${m}${c ? "" : " " + JSON.stringify(x)}`); if (!c) fails.push(m); };
const window = {}; new Function("window", fs.readFileSync(path.join(dist, "nabiad/src/rarbot-talk.js"), "utf8"))(window); const X = window.RARBOT_TALK;
const sets = [require("./questions.cjs"), require("./questions-2.cjs"), require("./questions-3.cjs"), require("./questions-4.cjs")], list = sets.flatMap(s => ["finance", "shop", "staff"].flatMap(k => s[k].map(r => r[0])));
const SUMS = { "25000 + 12%": "25,000 + 12% = 28,000", "৫ লাখ থেকে ৭৫ হাজার বাদ দিলে কত?": "5,00,000 - 75,000 = 4,25,000", "(1200+300)*2": "(1,200 + 300) × 2 = 3,000", "10% of 45000": "45,000 × 10% = 4,500", "100/3": "100 ÷ 3 = 33.33", "50-80": "50 - 80 = -30",
  "10/0": null, "23-12-2026": null, "01788-609529": null, "2+": null, "(2+3": null, "আজ 500 টাকার perfume": null, "1500": null, "2.5 lakh + 10 hajar": "2,50,000 + 10,000 = 2,60,000" };
const ROMAN = { "ajker collection koto": "আজকের collection কত", "what is the bank balance": "what is the bank balance", "how to add a new product": "how to add a new product", "partyr balnce koto": "party র balance কত", "Karim Traders er taka": "Karim Traders এর টাকা", "collecton report": "collection report", "10tay ashbo": "10টায় আসব" };
const all = [...new Set([...list, ...Object.keys(SUMS), ...Object.keys(ROMAN)])];
const inc = path.join(dist, "nabiad.com/wp-content/plugins/rar-ai-admin/includes");
const php = JSON.parse(execFileSync("php", ["-r", `define('ABSPATH','/');function wp_rand($a,$b){return $a;}require '${inc}/class-rar-ai-bot-answers.php';require '${inc}/class-rar-ai-talk.php';$t=new RAR_AI_Talk('staff');$o=array();foreach(json_decode(file_get_contents('php://stdin'),true) as $q)$o[]=array($t->norm($q),$t->calc($q));echo json_encode($o);`], { input: JSON.stringify(all), encoding: "utf8" })), N = s => s == null ? null : String(s).normalize("NFC");
const js = all.map(q => [X.norm(q), X.calc(q)]);
for (const [i, name] of [[0, "romanized Bangla"], [1, "sums"]]) { const bad = all.filter((q, k) => N(js[k][i]) !== N(php[k][i])).map(q => [q, js[all.indexOf(q)][i], php[all.indexOf(q)][i]]); ok(!bad.length, `${name}: both languages agree on ${all.length} questions`, bad); }
for (const [q, a] of Object.entries(SUMS)) ok(X.calc(q) === a, `sum: ${q}`, X.calc(q));
for (const [q, a] of Object.entries(ROMAN)) ok(N(X.norm(q)) === N(a), `reads: ${q}`, X.norm(q));
const read = f => JSON.parse(fs.readFileSync(path.join(__dirname, "../talk", f + ".json"), "utf8"));
for (const f of ["common", "finance", "shop", "staff"]) { const bad = read(f).talk.filter(([, bn, en]) => bn.some(t => /[—→]|\*\*/.test(t) || t[0] !== "@" && t[0] !== "{" && !/[\u0980-\u09FF]/.test(t)) || !en || /[\u0980-\u09FF]/.test(en.replace(/"[^"]*"/g, ""))); ok(!bad.length, `talk/${f}.json: Bangla answers, English ones for those who ask, plain text`, bad); }
ok(!/লাভ \d|৳/.test(JSON.stringify(read("shop").talk)), "the shoppers' answers hold no amounts");
if (fails.length) { console.error(`\n${fails.length} failed`); process.exit(1); } console.log("\nall good");
