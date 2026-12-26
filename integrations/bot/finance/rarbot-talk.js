/* What the Finance bot knows besides its figures: romanized Bangla ("kivabe" = "কীভাবে"), common misspellings, how-to answers, small talk,
   sums, and the figures that compare or rank. Loaded just before rarbot.js, which works without it (it then knows less).
   The words and answers are data: integrations/bot/talk/*.json, shared with the nabiad.com bots. No AI, no network of its own, nothing is saved. */
"use strict";
(() => {
  const D = /* @talk */null;
  const NC = s => String(s ?? "").normalize("NFC"), rx = s => new RegExp(NC(s), "i"), made = new Map();
  const test = (p, ...q) => { let r = made.get(p); if (!r) made.set(p, r = rx(p)); return q.some(x => r.test(x)); };

  /* ---------- romanized Bangla ---------- */
  const fold = w => D.words.fold.reduce((s, [a, b]) => s.split(a).join(b), w).replace(/(.)\1+/g, "$1");
  const keep = new Set(D.words.keep.split(" ")), eng = new Set(D.words.english.split(" ")), exact = new Map(), loose = new Map();
  for (const [bn, l] of Object.entries(D.words.bn)) for (const w of l.split(" ")) if (!exact.has(w)) exact.set(w, NC(bn));
  for (const [w, bn] of exact) if (w.length > 3 && !loose.has(fold(w))) loose.set(fold(w), bn);
  const ends = Object.entries(D.words.ends).sort((a, b) => b[0].length - a[0].length), long = [...keep].filter(w => w.length > 5);
  /* one letter wrong, missing, extra or swapped with its neighbour */
  function near(a, b) {
    if (Math.abs(a.length - b.length) > 1 || a[0] !== b[0]) return false;
    let i = 0; while (i < a.length && a[i] === b[i]) i++;
    const x = a.slice(i), y = b.slice(i);
    return x.slice(1) === y || x === y.slice(1) || x.slice(1) === y.slice(1) || x.length > 1 && x[0] === y[1] && x[1] === y[0] && x.slice(2) === y.slice(2);
  }
  function norm(s) {
    const ws = String(s).toLowerCase().match(/[a-z]+/g) || [], known = w => !keep.has(w) && !eng.has(w);
    if (!ws.length) return s;
    const hits = ws.filter(w => known(w) && exact.has(w)).length, en = ws.filter(w => eng.has(w)).length, bangla = /[\u0985-\u09B9]/.test(s) || hits > en;
    return String(s).replace(/[a-z]+/gi, word => {
      const w = word.toLowerCase(); if (!known(w)) return word;
      if (bangla) {
        if (exact.has(w)) return exact.get(w);
        for (const [e, bn] of ends) { const stem = w.slice(0, -e.length); if (stem.length > 2 && w.endsWith(e)) { if (keep.has(stem)) return stem + " " + bn; if (exact.has(stem)) return exact.get(stem) + bn; } }
        if (w.length > 3 && loose.has(fold(w))) return loose.get(fold(w));
      }
      return w.length > 5 && long.find(k => near(w, k)) || word;
    });
  }

  /* "assalamu alaikum vai, collection koto": what follows the greeting is the question */
  const LEAD = rx(`^((${D.words.lead}) )+(?=\\S+ \\S)`), lead = q => { const x = q.replace(LEAD, ""); return x.split(" ").length > 1 ? x : q; };
  const hint = (q, n) => D.hints.find(h => test(h[0], q, n)).slice(1);

  /* ---------- questions with a ready answer ---------- */
  const FIGURE = "(^| )(কত|কতো|কয়টা|koto|how (much|many))( |$)";
  let said = "";
  /* q: the cleaned question, n: the same with romanized Bangla turned into Bangla; the entry with the most matching parts wins */
  function find(q, n) {
    const words = n.split(" ").length, figure = test(FIGURE, q, n); let best = null, top = 0;
    for (const e of D.talk) {
      const [k, , , o = {}] = e; if (k.length <= top || words > (o.max || 16) || figure && o.how || o.not && test(o.not, q, n)) continue;
      if (k.every(p => test(p, q, n))) { best = e; top = k.length; }
    }
    return best;
  }
  function say(e, en, name) {
    let t = e[2]; if (!en) { const l = e[1].length > 1 ? e[1].filter(x => x !== said) : e[1]; t = said = l[Math.floor(Math.random() * l.length)]; }
    return t.replace(/\{(who|priv)\}/g, (_, k) => D[k][en ? 1 : 0]).replace(/\{n\}/g, name);
  }

  /* ---------- sums ---------- */
  const show = n => Number(n.toFixed(2)).toLocaleString("en-IN", { maximumFractionDigits: 2 });
  function calc(raw) {
    let s = NC(raw).toLowerCase().replace(/[০-৯]/g, d => "০১২৩৪৫৬৭৮৯".indexOf(d)).replace(/(\d),(?=\d)/g, "$1").replace(/[৳=?।,]|tk\b|taka\b/g, " ");
    if (/\d-\d+-\d|(^|\D)0\d{3}/.test(s)) return null;   /* a date or a phone number */
    const r = (p, to) => { s = s.replace(new RegExp(NC(p), "g"), to); };
    /* "3 লাখ 50 হাজার" is one number */
    const UNIT = [["কোটি|koti|crore", 1e7], ["লাখ|লক্ষ|lakh|lac|lak", 1e5], ["হাজার|hajar|hazar|thousand|k(?![a-z])", 1e3]], one = `(\\d+(?:\\.\\d+)?) ?(${UNIT.map(u => u[0]).join("|")})`;
    r(`${one}(?: ?${one})*`, m => +[...m.matchAll(new RegExp(NC(one), "g"))].reduce((t, [, n, u]) => t + n * UNIT.find(x => rx(`^(${x[0]})`).test(u))[1], 0).toFixed(2));
    r("শতাংশ|পার্সেন্ট|percent|per cent", "%");
    r("(\\d[\\d.]*) ?(?:এর |টাকার |er |of )(\\d[\\d.]*) ?%", "$1*$2%"); r("(\\d[\\d.]*) ?% ?(?:of|এর) (\\d[\\d.]*)", "$2*$1%");
    r("(\\d[\\d.]*) (?:থেকে|theke) (\\d[\\d.]*) ?(%?) ?(?:টাকা )?(?:বাদ|বিয়োগ|কম|bad|minus)", "$1-$2$3");
    r("(\\d[\\d.]*) ?(?:কে|ke) (\\d[\\d.]*) (?:দিয়ে|diye) (ভাগ|vag|bhag|গুণ|gun)", (_, a, b, o) => a + (/^(গ|g)/.test(o) ? "*" : "/") + b);
    r("যোগ|plus|jog", "+"); r("বিয়োগ|বাদ|minus|biyog", "-"); r("গুণন?|times|gun(?![a-z])|[x×✕]", "*"); r("ভাগ|divided by|vag|bhag|÷", "/");
    r("দিলে|করলে|হয়|হবে|কত|কতো|সমান|হিসাব|করো|করুন|টাকা|হলে|বলো|dile|korle|hoy|hobe|koto|koro|hisab|calculate|what is|how much is|equals", " "); s = s.trim();
    if (!/^[\d.+\-*/()% ]+$/.test(s) || !/\d[ )%]*[+\-*/]+[ (]*\d/.test(s)) return null;
    const tok = s.match(/\d+\.?\d*|\.\d+|[+\-*/()%]/g); let i = 0;
    /* a% after + or - is a share of what stands before it: 25,000 + 12% */
    const atom = () => { let v; if (tok[i] === "(") { i++; v = sum(); if (tok[i++] !== ")") throw 0; } else if (tok[i] === "-") { i++; return { v: -atom().v }; } else { v = parseFloat(tok[i++]); if (isNaN(v)) throw 0; } if (tok[i] === "%") { i++; return { v: v / 100, p: 1 }; } return { v }; };
    const part = () => { let a = atom(); while (tok[i] === "*" || tok[i] === "/") { const o = tok[i++], b = atom().v; a = { v: o === "*" ? a.v * b : a.v / b }; } return a; };
    const sum = () => { let a = part().v; while (tok[i] === "+" || tok[i] === "-") { const o = tok[i++], b = part(), x = b.p ? a * b.v : b.v; a = o === "+" ? a + x : a - x; } return a; };
    try { const v = sum(); return i === tok.length && isFinite(v) ? `${s.replace(/\d+\.?\d*/g, x => show(+x)).replace(/ *([+\-*/]) */g, " $1 ").replace(/\*/g, "×").replace(/\//g, "÷")} = ${show(v)}` : null; } catch { return null; }
  }

  /* ---------- the day and the time ---------- */
  function clock(n, c) {
    const d = new Date(), loc = c.en() ? "en-GB" : "bn-BD";
    if (test("(কয়টা|কত|কটা) (বাজে|বাজল)|(এখন )?সময় কত|what( is|s)? (the )?time|time (কত|koto|now)", n)) return c.T("এখন সময় ", "It is ") + d.toLocaleTimeString("en-US", { hour: "numeric", minute: "2-digit" }) + c.T("।", ".");
    const off = test("আগামীকাল|tomorrow", n) || test("(^| )কাল(কে)?( |$)", n) && test("(কি|কী) বার", n) ? 1 : test("গতকাল|yesterday", n) ? -1 : 0;
    if (n.split(" ").length > 7 || !test("(কি|কী|কোন) বার|বার (কি|কী)|আজ(কে|কের)? (কত )?(তারিখ|date)|(তারিখ|date) (কত|কী|কি)$|what day|today s date|what( is|s)? (the )?date", n)) return null;
    d.setDate(d.getDate() + off);
    return c.T(["গতকাল ছিল ", "আজ ", "আগামীকাল "][off + 1], ["Yesterday was ", "Today is ", "Tomorrow is "][off + 1]) + d.toLocaleDateString(loc, { weekday: "long" }) + ", " + dmy(iso(d)) + c.T("।", ".");
  }

  /* ---------- figures that compare, rank or sum up ---------- */
  const live = r => r.status === "approved" || r.status === "pending", ok = r => r.status === "approved";
  const span = w => w.from === w.to ? dmy(w.from) : dmy(w.from) + " – " + dmy(w.to);
  const month = () => ({ from: today().slice(0, 7) + "-01", to: today() });
  async function partyNames() { const l = (await API.dparties().catch(() => [])).filter(p => p.active !== false).map(p => p.name); return l; }
  function ranked(rows) { const by = {}; rows.forEach(r => by[r.party] = (by[r.party] || 0) + r.amount); return Object.entries(by).sort((a, b) => b[1] - a[1]); }
  const src = (c, w) => c.T("কালেকশন", "Collections") + " " + span(w);

  const RUN = {
    async sum(q, c) {
      const w = c.when(q) || { from: today(), to: today(), label: c.T("আজ", "today") }, rows = await API.dcolRange(w.from, w.to), a = rows.filter(ok), p = rows.filter(r => r.status === "pending"), pe = S.cheques.filter(x => x.status === "Pending"), todo = c.alerts();
      const o = [c.T("কালেকশন", "Collection") + ": " + c.tk(sumAmt(a)) + ` (${a.length}${c.T("টা", "")})` + (p.length ? c.T(`, Approve বাকি ${p.length}টা ${c.tk(sumAmt(p))}`, `, ${p.length} waiting: ${c.tk(sumAmt(p))}`) : "")];
      const ch = S.cheques.filter(x => x.date >= w.from && x.date <= w.to); if (ch.length) o.push(c.T(`এই সময়ের চেক: ${ch.length}টা, ${c.tk(sumAmt(ch))}`, `Cheques dated then: ${ch.length}, ${c.tk(sumAmt(ch))}`));
      o.push(c.T(`Pending চেক: ${pe.length}টা, ${c.tk(sumAmt(pe))}`, `Pending cheques: ${pe.length}, ${c.tk(sumAmt(pe))}`));
      if (S.lastBal) { const m = await balancesOn(S.lastBal), n = S.accounts.filter(x => m[x.code]).reduce((s, x) => s + (m[x.code].total || 0), 0); o.push(c.T(`ব্যাংক ব্যালেন্স (${dmy(S.lastBal)}): ${c.tk(n)}`, `Bank balance (${dmy(S.lastBal)}): ${c.tk(n)}`)); }
      if (todo.length) o.push(c.T("দেখা দরকার: ", "Needs a look: ") + todo.slice(0, 3).join("; "));
      return { t: c.T(`${w.label} এক নজরে:`, `At a glance, ${w.label}:`) + "\n" + o.map(x => "• " + x).join("\n"), src: span(w), link: c.page("dash") };
    },
    /* this period against the one before it, up to the same day, so that half a month is not held against a whole one */
    async cmp(q, c) {
      const t = today(), y = addDays(t, -1); let a, b, la, lb;
      if (test("সপ্তাহ|\\bweek", q)) { a = { from: addDays(t, -6), to: t }; b = { from: addDays(t, -13), to: addDays(t, -7) }; la = c.T("গত ৭ দিনে", "the last 7 days"); lb = c.T("তার আগের ৭ দিনে", "the 7 days before"); }
      else if (test("আজ|গতকাল|\\btoday|\\byesterday", q) && !test("মাস|\\bmonth", q)) { a = { from: t, to: t }; b = { from: y, to: y }; la = c.T("আজ", "today"); lb = c.T("গতকাল", "yesterday"); }
      else { a = month(); const e = addDays(a.from, -1), f = e.slice(0, 7) + "-01", d = e.slice(0, 8) + t.slice(8); b = { from: f, to: d < e ? d : e }; la = c.T("এই মাসে", "this month"); lb = c.T(`গত মাসের একই সময়ে`, "the same days last month"); }
      const [x, z] = (await Promise.all([a, b].map(w => API.dcolRange(w.from, w.to)))).map(l => sumAmt(l.filter(ok))), df = x - z;
      return { t: c.T(`Approved কালেকশন ${la} ${c.tk(x)}, ${lb} ${c.tk(z)}। `, `Approved collection ${la}: ${c.tk(x)}; ${lb}: ${c.tk(z)}. `) + (df ? c.T(`অর্থাৎ ${c.tk(Math.abs(df))} ${df > 0 ? "বেশি" : "কম"}`, `That is ${c.tk(Math.abs(df))} ${df > 0 ? "more" : "less"}`) + (z ? ` (${Math.round(Math.abs(df) / z * 100)}%)` : "") + c.T("।", ".") : c.T("দুটোই সমান, কম-বেশি নেই।", "No more and no less: they are equal.")), src: src(c, { from: b.from, to: a.to }), link: c.page("dsum", "dcol") };
    },
    async top(q, c) {
      const w = c.when(q) || { ...month(), label: c.T("এই মাসে", "this month") }, l = ranked((await API.dcolRange(w.from, w.to)).filter(ok)), low = test("সবচেয়ে কম|কম (দি|টাকা|কালেকশন)|lowest|least", q); if (low) l.reverse();
      const n = c.wide() ? 50 : 5;
      return { t: l.length ? c.T(`${w.label} সবচেয়ে ${low ? "কম" : "বেশি"} কালেকশন ${l[0][0]}-এর, ${c.tk(l[0][1])}।`, `${low ? "Lowest" : "Highest"} collection ${w.label}: ${l[0][0]}, ${c.tk(l[0][1])}.`) + (l.length > 1 ? "\n" + l.slice(0, n).map(([p, a], i) => `${i + 1}. ${p}: ${c.tk(a)}`).join("\n") : "") + (l.length > n ? c.T(`\nআরও ${l.length - n}টা পার্টি আছে।`, `\nand ${l.length - n} more parties.`) : "") : c.T(`${w.label} কোনো Approved কালেকশন নেই।`, `No approved collection ${w.label}.`), src: src(c, w), link: c.page("dsum", "dcol") };
    },
    async zero(q, c) {
      const w = c.when(q) || { ...month(), label: c.T("এই মাসে", "this month") }, all = await partyNames(), paid = new Set((await API.dcolRange(w.from, w.to)).filter(live).map(r => r.party)), l = all.filter(p => !paid.has(p)), n = c.wide() ? 200 : 10;
      if (!all.length) return { t: c.T("পার্টি তালিকায় কোনো চালু পার্টি পাইনি।", "I found no active party in the list."), link: c.page("dparty") };
      return { t: l.length ? c.T(`${w.label} কালেকশন দেয়নি ${all.length}টার মধ্যে ${l.length}টা পার্টি:`, `${l.length} of ${all.length} parties have no collection ${w.label}:`) + "\n" + l.slice(0, n).map(p => "• " + p).join("\n") + (l.length > n ? c.T(`\nআরও ${l.length - n}টা আছে। "সব দেখাও" বলুন।`, `\nand ${l.length - n} more.`) : "") : c.T(`${w.label} সব পার্টির কালেকশন আছে।`, `Every party has a collection ${w.label}.`), src: src(c, w), link: c.page("dparty") };
    },
    async parties(q, c) { const all = await API.dparties(), on = all.filter(p => p.active !== false).length; return { t: c.T(`পার্টি তালিকায় চালু পার্টি ${on}টা`, `${on} active parties in the list`) + (all.length > on ? c.T(`, নিষ্ক্রিয় ${all.length - on}টা`, `, ${all.length - on} inactive`) : "") + c.T("।", "."), src: c.T("পার্টি তালিকা", "Party list"), link: c.page("dparty") }; },
    /* one party by name: this month unless another time is asked for, and the latest one */
    async party(q, c) {
      const t = today(), w = c.when(q) || { ...month(), label: c.T("এই মাসে", "this month") }, p = await partyIn(q); if (!p) return RUN.top(q, c);
      const from = [w.from, addDays(t, -90)].sort()[0], rows = (await API.dcolRange(from, t)).filter(r => r.party === p && live(r)), l = rows.filter(r => r.date >= w.from && r.date <= w.to), a = l.filter(ok), pe = l.filter(r => !ok(r)), last = rows.map(r => r.date).sort().pop();
      return { t: `${p}: ` + (l.length ? c.T(`${w.label} Approved কালেকশন ${c.tk(sumAmt(a))} (${a.length}টা)।`, `approved collection ${w.label} ${c.tk(sumAmt(a))} (${a.length}).`) + (pe.length ? c.T(` Approve বাকি ${c.tk(sumAmt(pe))}।`, ` Waiting: ${c.tk(sumAmt(pe))}.`) : "") : c.T(`${w.label} কোনো কালেকশন নেই।`, `no collection ${w.label}.`)) + (last ? c.T(` শেষ জমা ${dmy(last)}।`, ` Last one on ${dmy(last)}.`) : c.T(" গত ৯০ দিনে কোনো জমা পাইনি।", " None in the last 90 days.")), src: src(c, w), link: c.page("drep", "dsum") };
    },
    /* spending as in the Cash Review: bank deposits are transfers, not spending */
    async exp(q, c) {
      if (!c.page("cashchk", "cashsum")) return { t: c.T("Cash-এর হিসাব দেখার অনুমতি আপনার নেই।", "You do not have access to the cash figures.") };
      const w = c.when(q) || { from: today(), to: today(), label: c.T("আজ", "today") }, [old, books] = await Promise.all([API.cashRange(w.from, w.to), API.cbRange(w.from, w.to)]), by = new Map(old.map(r => [r.date, cashItems(r.items)])); books.forEach(b => by.set(b.date, cbGroup(b).items));
      const link = c.page("cashsum", "cashrep"), at = { src: `Cash ${span(w)}`, link }; if (!by.size) return { t: c.T(`${w.label} কোনো Cash খাতা লেখা নেই, তাই খরচ বলা যাচ্ছে না।`, `There is no Cash Book ${w.label}, so I cannot tell the spending.`), ...at };
      const sum = {}; let r = 0, p = 0; for (const it of by.values()) { const x = cashTotals(it); r += x.r; p += x.p; for (const [k, v] of Object.entries(it)) if (cashType(k) === "payment" && k !== "bank_out") sum[k] = (sum[k] || 0) + (+v.a || 0); }
      return { t: c.T(`${w.label} Cash থেকে খরচ ${c.tk(p)}, জমা ${c.tk(r)}।`, `Paid from cash ${w.label}: ${c.tk(p)}; received: ${c.tk(r)}.`) + Object.entries(sum).filter(x => x[1]).sort((a, b) => b[1] - a[1]).slice(0, 6).map(([k, n]) => `\n• ${cashLabel(k)}: ${c.tk(n)}`).join("") + (c.when(q) ? "" : ""), ...at };
    },
    next(q, c) {
      const t = today(), one = test("আগামীকাল|\\btomorrow", q) ? 1 : test("পরশু", q) ? 2 : 0, a = addDays(t, one || 0), b = one ? a : addDays(t, 7), l = S.cheques.filter(x => x.status === "Pending" && x.date >= a && x.date <= b).sort((x, y) => x.date.localeCompare(y.date)), n = c.wide() ? 100 : 6, when = one ? dmy(a) : c.T("আগামী ৭ দিনে", "in the next 7 days");
      return { t: l.length ? c.T(`${when} Pending চেক ${l.length}টা, মোট ${c.tk(sumAmt(l))}:`, `${l.length} pending cheques ${when}, ${c.tk(sumAmt(l))}:`) + "\n" + l.slice(0, n).map(x => `${dmy(x.date)} · ${x.code} · ${x.no}: ${c.tk(x.amount)}`).join("\n") + (l.length > n ? c.T(`\nআরও ${l.length - n}টা আছে।`, `\nand ${l.length - n} more.`) : "") : c.T(`${when} কোনো Pending চেক নেই।`, `No pending cheques ${when}.`), src: c.T("চেক রেজিস্টার", "Cheque register"), link: c.page("cheques") };
    },
    pl: (q, c) => c.page("pl") ? { t: c.T("লাভ-ক্ষতির হিসাব আমি নিজে করি না, এটা লাভ-ক্ষতি পেজে তারিখ বেছে দেখুন।", "I do not work out profit myself. Choose the dates on the Profit and Loss page (লাভ-ক্ষতি)."), link: "pl" } : { t: c.T("লাভ-ক্ষতি দেখার অনুমতি আপনার নেই।", "You do not have access to profit and loss (লাভ-ক্ষতি).") },
    inv: (q, c) => ({ t: c.T("ইনভেন্টরির সংখ্যা আমি এখনো পড়ি না, ভুল বলব না। ইনভেন্টরি ড্যাশবোর্ডে stock আর বাকি delivery দেখা যায়।", "I do not read Inventory figures yet. The Inventory dashboard shows stock and pending deliveries."), link: c.page("ivdash") })
  };
  /* a party named in full, or by a first word that only one party has */
  async function partyIn(q) {
    const rows = await API.dcolRange(addDays(today(), -90), today()).catch(() => []), all = [...new Set([...await partyNames(), ...rows.map(r => r.party)])], cl = s => NC(s).toLowerCase().replace(/[^\p{L}\p{M}\p{N}]+/gu, " ").trim(), Q = " " + cl(q) + " ";
    const full = all.filter(p => cl(p).length > 3 && Q.includes(cl(p))).sort((a, b) => b.length - a.length)[0]; if (full) return full;
    const first = all.filter(p => { const f = cl(p).split(" ")[0]; return f.length > 3 && !keep.has(f) && !exact.has(f) && Q.includes(` ${f} `); }); return first.length === 1 ? first[0] : null;
  }
  const PARTY = "পার্টি|\\bpart(y|ies)\\b|\\bdealers?\\b|ডিলার|দোকান", COL = "কালেকশন|কালেকসন|\\bcollections?\\b|আদায়", OTHER = "চেক|\\bcheque|\\bcheck|ব্যাংক|\\bbank|ক্যাশ|\\bcash|নগদ|রিমাইন্ডার|\\bremind";
  /* which of RUN a question is about, or null */
  async function kind(q, n) {
    const is = p => test(p, q, n), other = is(OTHER);
    if (is("ভালোবাস|ভালবাস")) return null;
    if (is("approve|অনুমোদন") && is("বাকি|pending|কয়টা|কত") && !is("চেক|cheque")) return "col";
    if (!is("(^| )কার |কাছ") && is("বেড়েছে|কমেছে|বাড়ছে|কমছে|বাড়ল|কমল") && !other && !is(PARTY)) return "cmp";
    if (!is("(^| )কার |কাছ") && is("(চেয়ে|তুলনা|\\bcompared?\\b|\\bvs\\b|\\bthan\\b|থেকে).*(বেশি|কম|গত|আগের|\\blast|\\bmore|\\bless|month|week|মাস|সপ্তাহ|গতকাল)|(বেশি|কম) (না|নাকি) (কম|বেশি)|তুলনায়|\\bbetter\\b|\\bworse\\b") && is("মাস|সপ্তাহ|গতকাল|\\bmonth|\\bweek|\\byesterday") && !other && !is(PARTY)) return "cmp";
    if (is("(^| )কার (কাছ|থেকে).*(বেশি|কম|সেরা)|(^| )কে .*(সবচেয়ে|বেশি).*(টাকা|দি)")) return "top";
    if (is(PARTY) || is(COL)) {
      if (is("দেয় ?(নি|না|নাই|নেই)|দেয়নি|দিচ্ছে না|(কোনো|no) (কালেকশন|collection) (নেই|নাই)|not paid|(did ?n.?t|have ?n.?t|not) (pay|paid|give)|বাকি (রেখেছে|আছে কোন)") && is(PARTY)) return "zero";
      if (is("সবচেয়ে|সব(ার)? (থেকে|চাইতে)|\\btop\\b|\\bbest\\b|বেশি|সেরা|শীর্ষ|বড়|highest|biggest|most|lowest|কম (দি|কালেকশন)") && (is(PARTY) || is("(^| )(কে|কার|who)( |$)"))) return "top";
      if (is(PARTY) && is("কয়টা|কতটা|কতজন|কত জন|মোট|how many|কতগুলো|(^| )কত( |$)") && !is(COL + "|টাকা|দি(ল|য়েছে|ছে)|\\bpaid|\\bpay")) return "parties";
    }
    if (is("(^| )খরচ|\\bexpenses?\\b|\\bspen(t|d|ding)\\b|ব্যয়") && !is(COL)) return "exp";
    if (is("চেক|\\bcheques?\\b") && is("আগামী|সামনে|\\bupcoming|\\bnext\\b|\\btomorrow|পরশু")) return "next";
    if (is("(^| )লাভ|লোকসান|(^| )ক্ষতি|\\bprofit|\\bloss\\b") && !other && !is(COL)) return "pl";
    if (is("স্টক|\\bstocks?\\b|ইনভেন্টরি|\\binventory|গোডাউন|\\bgodown") && !other && !is(COL)) return "inv";
    if (!other && !is(PARTY) && is("সারাংশ|সামারি|\\bsummary|\\boverview|এক নজরে|সব ?মিলিয়ে|(আজ|গতকাল|দিনের|মাস|সপ্তাহ|এখন).*(অবস্থা|খবর|রিপোর্ট|\\breport|হিসাব|আপডেট|update)|(অবস্থা|খবর|রিপোর্ট|report|situation|update).*(আজ|today|মাস)|how.*(day|business) (going|doing)") && (!is(COL) || is("সারাংশ|\\boverview"))) return "sum";
    if (!other && is("টাকা|দি(ল|য়েছে|ছে|য়েছেন)|জমা|\\bpaid|\\bgave|কত|হিসাব|কালেকশন|collection|\\blast|শেষ|কবে") && !/^[\d\s+\-*/%.]+$/.test(q) && await partyIn(q)) return "party";
    return null;
  }
  const MORE = "^((আরও?|আরো|সব|সবগুলো|সবটা|পুরো|বাকিগুলো|বাকি|পুরোটা|show|all|more|full|details?|বিস্তারিত|একটু|the|me|list|লিস্ট|তালিকা|rest|see)( |$))+((দেখাও|দেখান|বলো|বলুন|বলেন|দাও|দিন|দেন|চাই|জানতে|দেখি|কী|কি|আছে|please)( |$))*$";
  /* T165: what RAR-AI may know besides the question, so that "ওটা কোথায় পাব?" makes sense: the chat's last lines and what this app is.
     A line with a figure, a date, an amount or an address stays here; rar-ai-ask checks again, with party names. No figure, party or
     account is ever a fact. */
  const PRIV = /[0-9০-৯৳@]/, ASKED = rx("RAR-AI-কে জিজ্ঞেস করব\\?|Ask RAR-AI\\?");
  function ai(msgs, raw, role, page, pages, name) {
    const ls = msgs.filter(m => !m.wipe && String(m.t || "").trim() && !(!m.me && ASKED.test(NC(m.t))));
    if (ls.at(-1)?.me && NC(ls.at(-1).t).trim() === NC(raw).trim()) ls.pop();
    const turns = ls.slice(-6).map(m => ({ who: m.me ? "user" : "bot", text: NC(m.t).trim().slice(0, 400) })).filter(x => !PRIV.test(x.text));
    const facts = [
      "App: NABIAD Smart Finance Suite, the office app of Nabiad Distribution for bank accounts, the Cash Book, cheques, collections, parties, sales and reminders.",
      `This person is signed in as ${{ admin: "Admin", boss: "Boss" }[role] || "Staff"}.`,
      ...(page ? [`They are on the page "${name(page)}".`] : []),
      `Pages they may open: ${pages.map(name).join(", ")}.`,
      "The bot in this app answers figures from the app's own data (bank balances, Cash Book, cheques, collections, reminders), opens pages and drafts reminders that are saved only after a press on Approve. Figures, party names and account numbers are never shared with RAR-AI: for those, tell the person to ask the bot here, for example \"আজকের কালেকশন কত?\".",
    ].map(text => ({ text: text.slice(0, 400) }));
    return { turns, facts };
  }
  window.RARBOT_TALK = { norm, lead, hint, find, say, calc, clock, kind, ai, run: RUN, more: q => test(MORE, q) };
})();
