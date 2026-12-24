#!/usr/bin/env node
/* Builds every RAR-AI bot from this folder, the one place they are edited.
   The shared look (look.js) is copied into each bot where its source has the line holding @look, so each site still loads one file.

     node integrations/bot/build.mjs                  writes dist/ (inside this folder, not committed)
     node integrations/bot/build.mjs --check A B      checks that the copies in local clones match: A = ruhulaminrevens/nabiad, B = ruhulaminrevens/nabiad.com
     node integrations/bot/build.mjs --sync A B       writes the built files into those clones (for a pull request there)

   Outputs:
     finance   -> nabiad:      src/rarbot.js, src/rarbot-talk.js             (Finance Suite, published by that repo's Pages)
                              supabase/functions/rar-ai-ask/**               (its server part, deployed to Supabase by hand)
     wordpress -> nabiad.com:  wp-content/plugins/rar-ai-admin/** (bot.js built)  (installed on the WordPress site, see README.md) */
import { readFileSync, writeFileSync, mkdirSync, readdirSync, statSync, rmSync, existsSync } from "node:fs";
import { dirname, join, relative } from "node:path";
import { fileURLToPath } from "node:url";

const HERE = dirname(fileURLToPath(import.meta.url));
/* the built copy of the look is compact (no comments or indents) to keep each site's download small; the readable one is look.js.
   look.js must not have "/*" inside a string or a regular expression. */
const LOOK = "  /* RAR-AI shared look: integrations/bot/look.js in ruhulaminrevens/RAR-AI */\n" + readFileSync(join(HERE, "look.js"), "utf8")
  .replace(/\/\*[\s\S]*?\*\//g, "").split("\n").map(l => l.trim()).filter(Boolean).join("\n") + "\n";
/* comments on lines of their own stay in the source only: the Finance Suite has a size budget for this file */
const OWN_LINES = /^[ \t]*\/\*(?!.*Built from|.*shared look)[^\n]*?(?:\*\/[ \t]*\n|\n(?:(?!\*\/)[\s\S])*?\*\/[ \t]*\n)/gm;
/* and so do comments at the end of a line, set off by three spaces */
const TAILS = /[ ]{3}\/\*(?!.*Built from)[^\n]*?\*\/[ \t]*$/gm;
const STAMP = "/* Built from ruhulaminrevens/RAR-AI integrations/bot. Edit it there. */\n";

/* one marker line, kept with its indent; a source without it is an error */
function withLook(src, name) {
  const lines = src.split("\n"), at = lines.findIndex(l => l.includes("/* @look */"));
  if (at < 0 || lines.findIndex((l, i) => i > at && l.includes("/* @look */")) > 0) throw new Error(`${name}: needs exactly one /* @look */ line`);
  lines.splice(at, 1, LOOK.replace(/\n$/, ""));
  return lines.join("\n");
}
const files = dir => readdirSync(dir).flatMap(f => statSync(join(dir, f)).isDirectory() ? files(join(dir, f)).map(x => join(f, x)) : [f]);

/* the check RAR-AI itself uses (shared/privateData.ts), as plain JavaScript: its only types are in one function head */
function privateData() {
  const src = readFileSync(join(HERE, "../../shared/privateData.ts"), "utf8"), typed = "hasPrivateData(text: string): boolean {";
  if (src.split(typed).length !== 2) throw new Error("shared/privateData.ts: the function head changed, update build.mjs");
  return src.replace(typed, "hasPrivateData(text) {");
}

/* talk/*.json: the words and answers the bots share. For one bot: its own entries first, then the common ones, macros (@how) written out */
const nfc = s => s.normalize("NFC");
function talk(bot) {
  const read = f => JSON.parse(readFileSync(join(HERE, "talk", f + ".json"), "utf8")), words = read("words"), common = read("common"), own = read(bot);
  const open = p => nfc(p).replace(/@(how|bot)\b/g, (_, m) => nfc(common.macros[m]));
  const list = [...own.talk, ...common.talk.filter(e => bot === "finance" || e[3]?.only !== "bot")].map(([k, bn, en, o = {}]) => {
    if (!Array.isArray(k) || !Array.isArray(bn) || !bn.length || typeof en !== "string") throw new Error(`talk/${bot}: bad entry ${JSON.stringify(k)}`);
    const { only, ...rest } = o, opt = { ...rest, ...(o.not && { not: open(o.not) }), ...(k.some(p => p.includes("@how")) && { how: 1 }) };
    k.map(open).forEach(p => new RegExp(p, "i"));
    return [k.map(open), bn.map(nfc), en, opt];
  });
  words.lead = nfc(words.lead); words.bn = Object.fromEntries(Object.entries(words.bn).map(([a, b]) => [nfc(a), b])); words.ends = Object.fromEntries(Object.entries(words.ends).map(([a, b]) => [a, nfc(b)]));
  return { words, who: own.who, priv: own.priv, hints: own.hints.map(h => h.map(nfc)), talk: list };
}

/* [target repo, path in it, content] */
function build() {
  const out = [];
  out.push(["nabiad", "src/rarbot.js", STAMP + withLook(readFileSync(join(HERE, "finance/rarbot.js"), "utf8"), "finance/rarbot.js").replace(OWN_LINES, "").replace(TAILS, "")]);
  const say = readFileSync(join(HERE, "finance/rarbot-talk.js"), "utf8"); if (say.split("/* @talk */null").length !== 2) throw new Error("finance/rarbot-talk.js: needs one /* @talk */null");
  out.push(["nabiad", "src/rarbot-talk.js", STAMP + say.replace("/* @talk */null", () => JSON.stringify(talk("finance"))).replace(OWN_LINES, "").replace(TAILS, "")]);
  const ask = "supabase/functions/rar-ai-ask/";
  for (const f of ["index.ts", "handler.js"]) out.push(["nabiad", ask + f, STAMP + readFileSync(join(HERE, "finance/rar-ai-ask", f), "utf8")]);
  out.push(["nabiad", ask + "private-data.js", STAMP + privateData()]);
  const wp = join(HERE, "wordpress/rar-ai-admin");
  for (const f of files(wp).sort()) {
    let c = readFileSync(join(wp, f), "utf8");
    if (f === "assets/bot.js") c = STAMP + withLook(c, "wordpress/rar-ai-admin/assets/bot.js");
    out.push(["nabiad.com", "wp-content/plugins/rar-ai-admin/" + f.split("\\").join("/"), c]);
  }
  /* as PHP, so that a browser asking for the file gets nothing */
  for (const b of ["shop", "staff"]) out.push(["nabiad.com", `wp-content/plugins/rar-ai-admin/includes/talk-${b}.php`, `<?php\n${STAMP}defined( 'ABSPATH' ) || exit;\nreturn json_decode( <<<'RARTALK'\n${JSON.stringify(talk(b))}\nRARTALK\n, true );\n`]);
  return out;
}

const [mode, finance, wordpress] = process.argv.slice(2), repo = { nabiad: finance, "nabiad.com": wordpress }, out = build();
if (!mode) {
  const dist = join(HERE, "dist"); rmSync(dist, { recursive: true, force: true });
  for (const [r, p, c] of out) { const f = join(dist, r, p); mkdirSync(dirname(f), { recursive: true }); writeFileSync(f, c); }
  console.log(`built ${out.length} files into ${relative(process.cwd(), dist) || "."}`);
} else if (mode === "--check" || mode === "--sync") {
  if (!finance || !wordpress) { console.error("give the two clone folders: nabiad, then nabiad.com"); process.exit(2); }
  let bad = 0;
  for (const [r, p, c] of out) {
    const f = join(repo[r], p), same = existsSync(f) && readFileSync(f, "utf8") === c;
    if (mode === "--sync" && !same) { mkdirSync(dirname(f), { recursive: true }); writeFileSync(f, c); console.log("wrote", r + ":" + p); }
    else if (!same) { bad++; console.log("differs", r + ":" + p); }
  }
  /* a plugin file that is not in this folder any more */
  const live = join(wordpress, "wp-content/plugins/rar-ai-admin");
  if (existsSync(live)) for (const f of files(live)) if (!out.some(([r, p]) => r === "nabiad.com" && p === "wp-content/plugins/rar-ai-admin/" + f.split("\\").join("/"))) {
    if (mode === "--sync") { rmSync(join(live, f)); console.log("removed", "nabiad.com:wp-content/plugins/rar-ai-admin/" + f); } else { bad++; console.log("extra", "nabiad.com:wp-content/plugins/rar-ai-admin/" + f); }
  }
  if (mode === "--check") { console.log(bad ? `${bad} file(s) differ` : "all copies match"); process.exit(bad ? 1 : 0); }
} else { console.error("unknown option " + mode); process.exit(2); }
