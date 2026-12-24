/* RAR-AI floating bot. Loaded by app.js after an office user signs in (Admin, Boss, Staff); in the live app it shows only
   when database/migrations/schema_bot_chat.sql is applied.
   A draggable robot: click = small chat beside it, minimise the chat = voice mode, and every spoken line is written into the chat.
   Answers come from rules and this app's own data (S, API). Only a question they cannot answer may go to RAR-AI, through this app's own
   server (Edge Function rar-ai-ask), after the user has agreed once; money, numbers and party names stay here.
   Every figure is computed here from those rows. The bot only drafts: a change is saved after a press on Approve, never by voice.
   It is personal: it greets the signed-in user by name, its brief follows that user's role, and each user has their own chat
   (live: table bot_messages, readable only by its owner and never stored on the device; demo: this browser, by user id).
   Voice typing uses the browser's own SpeechRecognition, which may send the audio to the browser maker's service. */
"use strict";
(() => {
  const NC = s => String(s ?? "").normalize("NFC");
  const rx = s => new RegExp(NC(s), "i");
  const DIG = "০১২৩৪৫৬৭৮৯";
  const clean = s => NC(s).toLowerCase().replace(/[০-৯]/g, d => DIG.indexOf(d)).replace(/[।,?!"'“”‘’()]|\.(?=\s|$)/g, " ").replace(/\s+/g, " ").trim();
  const isBn = s => /[\u0980-\u09F1\u09F4-\u09FF]/.test(s);
  const tk = n => "৳\u00A0" + money0(n);
  const clamp = (v, a, b) => Math.max(a, Math.min(b, v));
  const store = {
    get(area, k) { try { return JSON.parse(window[area].getItem(k)); } catch { return null; } },
    set(area, k, v) { try { window[area].setItem(k, JSON.stringify(v)); } catch { } }
  };

  /* ---------- 1. answers ---------- */
  let lg = "bn", topic = null;               // language of the current answer; subject of the last one ("and yesterday?")
  const T = (bn, en) => lg === "en" ? en : bn;
  /* Answers are in Bangla (with the usual English terms) whatever language a question or the app's menu is in. Asked for in words
     ("English-এ বলো"), everything is in English until Bangla is asked for. Kept for each user on the device. */
  const reply = v => v ? store.set("localStorage", "nabiad_bot_reply_" + uid, v) : store.get("localStorage", "nabiad_bot_reply_" + uid) === "en" ? "en" : "bn";
  const EN = "(?:english|ইংরেজি|ইংরেজী|ইংলিশ)", BN = "(?:bangla|বাংলা)", SAY = "বল|উত্তর|কথা|bol|kotha|answer|reply|speak|talk|tell";
  function tongue(q) {
    const is = p => rx(p).test(q), say = is(SAY), no = l => is(`${l}\\S*( \\S+){0,2} (না|নয়|na)( |$)|(don t|dont|not|no|stop) ([a-z]+ ){0,3}${l}`);
    const yes = l => !no(l) && (is(`^((only|full|in|শুধু) )?${l}(তে|য়|ে|y)?( (please|plz|only))?$`) || say && is(`(in|to|only|speak) ${l}|${l}[- ]?(এ|তে|ে|য়|e|te|y|ay)( |$)`)), e = yes(EN), b = yes(BN);
    if (is("মনে করি|mone kor|remind") || !say && !e && !b || !is(EN + "|" + BN)) return null;
    return is("mix|মিশ") ? "bn" : e !== b ? e ? "en" : "bn" : no(EN) ? "bn" : no(BN) ? "en" : null;
  }
  /* is there a question besides the wish for a language? */
  const more = q => q.split(" ").filter(w => !rx(`${EN}|${BN}|^(${SAY})|^(এ|তে|e|te|এখন|থেকে|এরপর|সব|সবসময়|সাথে|আর|আমা(র|কে)|তুমি|আপনি|শুধু|দা?[িে]?(ও|ন|বে|বেন)|কর(ো|ুন)?|না|নয়|ekhon|theke|sob|amar|sathe|dao|din|koro|na|in|to|only|please|now|on|from|me|with|always|can|you|don|t|do|not|mix|মিশিয়ে)$`).test(w)).length > 1;
  const MON = [["জানু", "jan"], ["ফেব্রু", "feb"], ["মার্চ", "mar"], ["এপ্রিল", "apr"], ["মে", "may"], ["জুন", "jun"], ["জুলাই", "jul"], ["আগস্ট|আগষ্ট", "aug"], ["সেপ্টে", "sep"], ["অক্টো", "oct"], ["নভে", "nov"], ["ডিসে", "dec"]];
  const NUMW = { "এক": 1, "একটা": 1, "দুই": 2, "দুটো": 2, "দুইটা": 2, "তিন": 3, "তিনটা": 3, "চার": 4, "চারটা": 4, "পাঁচ": 5, "পাঁচটা": 5, "ছয়": 6, "ছয়টা": 6, "সাত": 7, "সাতটা": 7, "আট": 8, "আটটা": 8, "নয়": 9, "নয়টা": 9, "দশ": 10, "দশটা": 10, "এগারো": 11, "এগারোটা": 11, "বারো": 12, "বারোটা": 12 };
  const NUMS = Object.fromEntries(Object.entries(NUMW).map(([k, v]) => [NC(k), v]));
  const has = (q, ...w) => { const ws = q.split(" "); return w.some(x => ws.includes(NC(x))); };

  /* which day or range a question is about; null when it names none */
  function when(q, future) {
    const t = today(), one = (d, label) => ({ from: d, to: d, label });
    let m = q.match(/\b(\d{1,2})[-/.](\d{1,2})[-/.](\d{4}|\d{2})\b/);
    const real = (y, mo, d) => { const s = `${y}-${pad(mo)}-${pad(d)}`; return iso(new Date(s + "T00:00:00")) === s ? s : null; };
    if (m) { const d = real(m[3].length === 2 ? "20" + m[3] : m[3], m[2], m[1]); if (d) return one(d, dmy(d)); }
    for (let i = 0; i < 12; i++) {
      m = q.match(new RegExp(NC(`(\\d{1,2})(?:ই|লা|রা|ঠা|শে|st|nd|rd|th)? (?:${MON[i][0]}|${MON[i][1]})`))) || q.match(new RegExp(`\\b${MON[i][1]}[a-z]* (\\d{1,2})\\b`));
      if (!m) continue;
      let y = +t.slice(0, 4), d = real(y, i + 1, m[1]);
      if (d && !future && d > t) d = real(--y, i + 1, m[1]);
      if (d && future && d < t) d = real(++y, i + 1, m[1]);
      if (d) return one(d, dmy(d));
    }
    /* a month by name: "নভেম্বর মাসে", "in November" */
    if (!future) for (let i = 0; i < 12; i++) {
      const bn = i === 4 ? "মে(র|তে)?( |$)" : MON[i][0], en = "jan(uary)? feb(ruary)? mar(ch)? apr(il)? (in_)may|may(?=_(month|মাস|20)) june? july? aug(ust)? sept?(ember)? oct(ober)? nov(ember)? dec(ember)?".split(" ")[i].replace(/_/g, " ");
      if (!new RegExp(NC(`(^| )(?:${bn}|(?:${en})(?= |$))`)).test(q)) continue;
      let y = +(q.match(/\b20\d\d\b/) || [t.slice(0, 4)])[0]; if (!/\b20\d\d\b/.test(q) && `${y}-${pad(i + 1)}-01` > t) y--;
      const from = `${y}-${pad(i + 1)}-01`, end = iso(new Date(y, i + 1, 0)), name = new Date(y, i, 1).toLocaleDateString(lg === "en" ? "en-GB" : "bn-BD", { month: "long" });
      return { from, to: end < t ? end : t, label: T(`${name} ${y}-এ`, `in ${name} ${y}`) };
    }
    if (rx("আজ|\\btoday\\b|\\baj(ker?)?\\b").test(q)) return one(t, T("আজ", "today"));
    if (rx("গতকাল|\\byesterday\\b|\\bgotokal\\b").test(q) || (!future && has(q, "কাল", "কালকে", "কালকের"))) return one(addDays(t, -1), T("গতকাল", "yesterday"));
    if (rx("সপ্তাহ|\\bweek\\b|7 (দিন|days?)").test(q)) return { from: addDays(t, -6), to: t, label: T("গত ৭ দিনে", "the last 7 days") };
    if (rx("(গত|আগের) মাস|last month").test(q)) { const e = addDays(t.slice(0, 7) + "-01", -1); return { from: e.slice(0, 7) + "-01", to: e, label: T("গত মাসে", "last month") }; }
    if (rx("মাস|\\bmonth\\b").test(q)) return { from: t.slice(0, 7) + "-01", to: t, label: T("এই মাসে", "this month") };
    return null;
  }

  const BANKS = [["ডাচ|\\bdutch|\\bdbbl", "DBBL"], ["ইসলামী ব্যাংক|ইসলামি ব্যাংক|\\bislami|\\bibbl", "IBBL"], ["ব্র্যাক|ব্রাক|\\bbrac", "BRAC"], ["সিটি|\\bcity", "CITY"], ["পূবালী|পুবালী|\\bpubali|\\bpbl", "PBL"], ["সোনালী|\\bsonali", "SONALI"], ["জনতা|\\bjanata", "JANATA"], ["অগ্রণী|\\bagrani", "AGRANI"], ["ইস্টার্ন|\\bebl", "EBL"], ["প্রাইম|\\bprime", "PRIME"], ["ট্রাস্ট|\\btrust", "TRUST"], ["উত্তরা|\\buttara", "UTTARA"]];
  async function aBank(q) {
    const w = when(q), d = w ? w.to : S.lastBal;
    if (!d) return { t: T("এখনো কোনো ব্যাংক ক্লোজিং সেভ করা নেই।", "No bank closing is saved yet.") };
    const map = await balancesOn(d), link = page("crep", "reports");
    if (!Object.keys(map).length) return { t: T(`${dmy(d)} তারিখে কোনো ব্যাংক ক্লোজিং সেভ করা নেই। শেষ ক্লোজিং ${dmy(S.lastBal)}।`, `No bank closing is saved for ${dmy(d)}. The last one is ${dmy(S.lastBal)}.`), link };
    let rows = S.accounts.filter(a => map[a.code]);
    const code = rows.filter(a => q.replace(/[\s-]/g, "").includes(a.code.toLowerCase().replace(/[\s-]/g, "")));
    const alias = BANKS.find(([p]) => rx(p).test(q)), named = alias && rows.filter(a => String(a.bank).toUpperCase().startsWith(alias[1]) || a.code.toUpperCase().startsWith(alias[1]));
    const holder = rows.filter(a => { const h = clean(a.holder); return h.length > 3 && q.includes(h); });
    let label = T("সব অ্যাকাউন্ট মিলিয়ে", "All accounts together");
    if (code.length) rows = code; else if (alias) { if (!named.length) return { t: T(`${alias[1]} নামে কোনো অ্যাকাউন্টের ব্যালেন্স পাইনি।`, `I found no ${alias[1]} account balance.`), link }; rows = named; } else if (holder.length) rows = holder;
    const picked = !!(code.length || alias || holder.length);
    if (picked) label = code.length || holder.length ? rows[0].holder : alias[1];
    const sum = rows.reduce((s, a) => s + (map[a.code].total || 0), 0), block = rows.reduce((s, a) => s + (map[a.code].block || 0), 0);
    let t = T(`${dmy(d)} তারিখের ক্লোজিং অনুযায়ী ${label} ব্যালেন্স ${tk(sum)}।`, `${label} at the ${dmy(d)} closing: ${tk(sum)}.`);
    if (!w && d < addDays(today(), -1)) t += T(" এর পরের কোনো ক্লোজিং সেভ করা নেই, তাই এটা আজকের ব্যালেন্স নয়।", " No later closing is saved, so this is not today's balance.");
    if (block) t += T(` এর মধ্যে ব্লক ${tk(block)}।`, ` Of this, ${tk(block)} is blocked.`);
    if (!picked) {
      const prev = await API.prevBalances(d);
      if (prev.date) { const df = sum - rows.reduce((s, a) => s + (prev.map[a.code]?.total || 0), 0); t += T(` আগের ক্লোজিং (${dmy(prev.date)}) থেকে ${tk(Math.abs(df))} ${df < 0 ? "কম" : "বেশি"}।`, ` That is ${tk(Math.abs(df))} ${df < 0 ? "less" : "more"} than the closing before it (${dmy(prev.date)}).`); }
    }
    if (rows.length > 1) t += "\n" + [...rows].sort((a, b) => map[b.code].total - map[a.code].total).slice(0, 4).map(a => `${a.code}: ${tk(map[a.code].total)}`).join("\n") + (rows.length > 4 ? T(`\nআরও ${rows.length - 4}টা অ্যাকাউন্ট আছে।`, `\nand ${rows.length - 4} more accounts.`) : "");
    return { t, src: T(`ব্যাংক ক্লোজিং ${dmy(d)}`, `Bank closing ${dmy(d)}`), link };
  }

  /* Cash Book: working days without one, drafts, and days when the counted cash differs. Same sum as the Cash Review page:
     opening + receipts - payments + withdrawn from bank - deposited in bank. */
  async function aCash(q) {
    const link = page("cashchk", "cashsum"), t0 = today(), last = [S.lastBook, S.lastCash].filter(Boolean).sort().pop();
    if (!link) return { t: T("Cash-এর হিসাব দেখার অনুমতি আপনার নেই।", "You do not have access to the cash figures.") };
    if (!last) return { t: T("এখনো কোনো দিনের Cash খাতা ফাইনাল করা নেই।", "No Cash Book day has been closed yet."), link };
    const w = when(q) || { from: last.slice(0, 7) + "-01", to: t0, label: "" }, asks = rx("pending|পেন্ডিং|বাকি|\\bbaki|ভুল|\\bdiff|পার্থক্য|অমিল|মিল|গরমিল|কম|বেশি|\\bshort|\\bmismatch|\\bwrong|\\bmissing").test(q);
    const [old, books] = await Promise.all([API.cashRange(w.from, w.to), API.cbRange(w.from, w.to)]), by = new Map(old.map(r => [r.date, r])); books.forEach(b => by.set(b.date, { ...b, book: true }));
    const days = [...by.values()].sort((a, b) => a.date.localeCompare(b.date)), num = n => n == null ? null : Number(n), src = `Cash ${w.from === w.to ? dmy(w.from) : dmy(w.from) + " – " + dmy(w.to)}`;
    if (!asks && days.length) {
      const d = days[days.length - 1], c = num(d.cash_in_hand);
      return { t: (c == null ? T(`${dmy(d.date)} তারিখের Cash খাতায় গোনা নগদ লেখা নেই।`, `The Cash Book for ${dmy(d.date)} has no counted cash.`) : T(`${dmy(d.date)} তারিখে গোনা নগদ ${tk(c)}।`, `Counted cash on ${dmy(d.date)}: ${tk(c)}.`)) + (d.date === last && last < addDays(t0, -1) ? T(" এর পরের কোনো Cash খাতা নেই, তাই এটা আজকের নগদ নয়।", " There is no later Cash Book, so this is not today's cash.") : ""), src, link };
    }
    const bad = [], empty = [], draft = [], none = [];
    for (const d of days) {
      if (d.status !== "final") draft.push(d.date);
      const items = d.book ? cbGroup(d).items : cashItems(d.items), tot = cashTotals(items), c = num(d.cash_in_hand);
      if (!Object.keys(items).length) { empty.push(d.date); continue; }   /* nothing entered: a difference would mean nothing */
      if (c == null) continue;
      const diff = Math.round((c - (Number(d.opening_cash) + tot.r - tot.p + (+items.bank_in?.a || 0) - (+items.bank_out?.a || 0))) * 100) / 100; if (diff) bad.push([d.date, diff]);
    }
    for (let d = w.from; d <= w.to && d < t0; d = addDays(d, 1)) if (!isFri(d) && !by.has(d)) none.push(d);
    const spans = l => { const o = []; l.forEach(d => { const p = o[o.length - 1]; let n = p && addDays(p[1], 1); if (n && isFri(n) && n !== d) n = addDays(n, 1); p && n === d ? p[1] = d : o.push([d, d]); }); return o.map(([a, b]) => a === b ? dmy(a) : T(`${dmy(a)} থেকে ${dmy(b)}`, `${dmy(a)} to ${dmy(b)}`)).join(", "); };
    const out = [];
    if (none.length) out.push(T(`Cash খাতা নেই ${none.length} দিনের (শুক্রবার বাদে): ${spans(none)}।`, `No Cash Book for ${none.length} day${none.length > 1 ? "s" : ""} (Fridays left out): ${spans(none)}.`));
    if (draft.length) out.push(T(`ফাইনাল করা বাকি: ${spans(draft)}।`, `Not closed yet: ${spans(draft)}.`));
    if (bad.length) out.push(T(`গোনা নগদ হিসাবের সাথে মেলেনি ${bad.length} দিন:`, `Counted cash differs on ${bad.length} day${bad.length > 1 ? "s" : ""}:`) + "\n" + bad.slice(0, 15).map(([d, n]) => `• ${dmy(d)}: ${tk(Math.abs(n))} ${n < 0 ? T("কম", "short") : T("বেশি", "over")}`).join("\n") + (bad.length > 15 ? T(`\nআরও ${bad.length - 15} দিন আছে।`, `\nand ${bad.length - 15} more.`) : ""));
    if (empty.length) out.push(T(`খাতায় জমা-খরচের কোনো লাইন নেই, তাই মেলানো যায়নি: ${spans(empty)}।`, `No receipt or payment lines, so these cannot be checked: ${spans(empty)}.`));
    if (!out.length) out.push(T("সব Cash খাতা করা আছে, নগদও মিলেছে।", "Every Cash Book is done and the cash matches."));
    if (w.to < t0 && workGap(last, t0) > 0) out.push(T(`শেষ Cash খাতা ${dmy(last)}, আজ পর্যন্ত ${workGap(last, t0)} কর্মদিবস বাকি।`, `The last Cash Book is ${dmy(last)}; ${workGap(last, t0)} working days are pending up to today.`));
    return { t: (w.label ? T(`${w.label} Cash-এর অবস্থা:`, `Cash ${w.label}:`) + "\n" : "") + out.join("\n"), src, link };
  }

  /* which bank or cash account the collections went into */
  async function aDeposit(q) {
    const w = when(q) || shownDay() || { from: today(), to: today(), label: T("আজ", "today") }, link = page("dsum", "dcol"), src = T("কালেকশন", "Collections") + ` ${w.from === w.to ? dmy(w.from) : dmy(w.from) + " – " + dmy(w.to)}`;
    let rows = (await API.dcolRange(w.from, w.to)).filter(r => r.status === "approved" || r.status === "pending"); if (mineOnly(q)) rows = rows.filter(isMine);
    const flat = q.replace(/[\s-]/g, ""), one = rows.filter(r => r.account && flat.includes(r.account.toLowerCase().replace(/[\s-]/g, ""))), alias = BANKS.find(([p]) => rx(p).test(q));
    if (one.length) rows = one; else if (alias) rows = rows.filter(r => { const a = S.accounts.find(x => x.code === r.account); return [r.account, a?.bank].some(s => String(s || "").toUpperCase().startsWith(alias[1])); });
    const name = alias && !one.length ? alias[1] + ": " : "";
    if (!rows.length) return { t: name + T(`${w.label} কালেকশনের কোনো টাকা জমা নেই।`, `no collection money deposited ${w.label}.`), src, link };
    const by = {}; rows.forEach(r => { const x = by[r.account || T("অ্যাকাউন্ট লেখা নেই", "No account given")] ||= { s: 0, n: 0 }; x.s += r.amount; x.n++; });
    const list = Object.entries(by).sort((a, b) => b[1].s - a[1].s), pe = rows.filter(r => r.status === "pending");
    let t = name + T(`${w.label} কালেকশনের জমা ${tk(sumAmt(rows))} (${rows.length}টা)।`, `collection deposits ${w.label}: ${tk(sumAmt(rows))} (${rows.length}).`);
    if (pe.length) t += T(` এর মধ্যে Approve বাকি ${tk(sumAmt(pe))}।`, ` Of this, ${tk(sumAmt(pe))} waits for approval.`);
    return { t: t + "\n" + list.slice(0, 12).map(([a, x]) => `${a}: ${tk(x.s)} (${x.n}${T("টা", "")})`).join("\n") + (list.length > 12 ? T(`\nআরও ${list.length - 12}টা অ্যাকাউন্ট আছে।`, `\nand ${list.length - 12} more accounts.`) : ""), src, link };
  }
  /* Collection Entry shows one day at a time: a question without a date is about that day */
  function shownDay() { const d = CUR === "dcol" && document.querySelector("#view input[type=date]")?.value; return d && /^\d{4}-\d\d-\d\d$/.test(d) ? { from: d, to: d, label: d === today() ? T("আজ", "today") : dmy(d) } : null; }

  /* a staff member's "my" means the rows they entered; Admin and Boss look after everyone's */
  const isMine = r => (r.uid || r.user_id) ? (r.uid || r.user_id) === S.me.id : (r.by || r.entered_by) === S.me.name;
  const mineOnly = q => S.me.role === "staff" && rx("আমার|\\bmy\\b|\\bamar\\b").test(q);

  const CST = [["Pending", "বাকি|পেন্ডিং|পেনডিং|\\bpending|\\bbaki"], ["Cleared", "ক্লিয়ার|পাস|\\bclear"], ["Bounced", "বাউন্স|\\bbounce"], ["Stopped", "স্টপ|\\bstop"], ["Cancelled", "বাতিল|\\bcancel"]];
  function aCheque(q) {
    const link = page("cheques"), src = T("চেক রেজিস্টার", "Cheque register"), row = c => `${c.code} · ${c.no}: ${tk(c.amount)}, ${dmy(c.date)}, ${c.status}`;
    const no = (q.match(/\b\d{4,}\b/) || [])[0];
    if (no) { const f = S.cheques.filter(c => String(c.no).replace(/^0+/, "") === no.replace(/^0+/, "")); return f.length ? { t: f.slice(0, 4).map(row).join("\n"), src, link } : { t: T(`${no} নম্বরের কোনো চেক পাইনি।`, `I found no cheque numbered ${no}.`), link }; }
    const w = when(q), st = (CST.find(([, p]) => rx(p).test(q)) || [])[0];
    const my = mineOnly(q);
    let list = S.cheques.filter(c => (!my || isMine(c)) && (!w || (c.date >= w.from && c.date <= w.to)) && (st ? c.status === st : w ? isLive(c) : c.status === "Pending"));
    const name = (my ? T("আপনার এন্ট্রি করা ", "of your ") : "") + (st || (w ? T("চালু", "live") : "Pending")), at = w ? w.label + " " : "";
    if (!list.length) return { t: T(`${at}কোনো ${name} চেক নেই।`, `No ${name} cheques${w ? " " + w.label : ""}.`), src, link };
    let t = T(`${at}${name} চেক ${list.length}টা, মোট ${tk(sumAmt(list))}।`, `${list.length} ${name} cheque${list.length > 1 ? "s" : ""}${w ? " " + w.label : ""}, ${tk(sumAmt(list))} in total.`);
    const old = list.filter(c => pendingOld().includes(c)).length;
    if (old) t += T(` এর মধ্যে ${old}টা পুরনো, ${CFG.PENDING_ALERT_DAYS ?? 3} দিনের বেশি হয়ে গেছে।`, ` ${old} of them ${old > 1 ? "are" : "is"} more than ${CFG.PENDING_ALERT_DAYS ?? 3} days old.`);
    list = [...list].sort((a, b) => a.date.localeCompare(b.date));
    return { t: t + "\n" + list.slice(0, 4).map(row).join("\n") + (list.length > 4 ? T(`\nআরও ${list.length - 4}টা আছে।`, `\nand ${list.length - 4} more.`) : ""), src, link };
  }

  async function aCollection(q) {
    const w = when(q) || shownDay() || { from: today(), to: today(), label: T("আজ", "today") }, link = page("dsum", "dcol");
    let rows = await API.dcolRange(w.from, w.to); const my = mineOnly(q); if (my) rows = rows.filter(isMine);
    const src = T("কালেকশন", "Collections") + ` ${w.from === w.to ? dmy(w.from) : dmy(w.from) + " – " + dmy(w.to)}`;
    const party = [...new Set(rows.map(r => r.party))].find(p => { const n = clean(p); return n.length > 3 && q.includes(n); });
    if (party) rows = rows.filter(r => r.party === party);
    const of = s => rows.filter(r => r.status === s), ok = of("approved"), pe = of("pending"), who = (my ? T("আপনার এন্ট্রি: ", "Your entries: ") : "") + (party ? party + ": " : "");
    if (!ok.length && !pe.length) return { t: who + (w.from === today() ? T("আজ এখনো কোনো কালেকশন এন্ট্রি হয়নি।", "no collection entered yet today.") : T(`${w.label} কোনো কালেকশন নেই।`, `no collection ${w.label}.`)), src, link };
    let t = who + T(`${w.label} Approved কালেকশন ${tk(sumAmt(ok))} (${ok.length}টা)।`, `approved collection ${w.label} is ${tk(sumAmt(ok))} (${ok.length}).`);
    if (pe.length) t += T(` Approve বাকি ${pe.length}টা, মোট ${tk(sumAmt(pe))}।`, ` ${pe.length} still wait for approval, ${tk(sumAmt(pe))} in total.`);
    if (!party) {
      const by = {}; ok.forEach(r => by[r.party] = (by[r.party] || 0) + r.amount);
      const top = Object.entries(by).sort((a, b) => b[1] - a[1]).slice(0, 3); if (top.length > 1) t += "\n" + top.map(([p, n]) => `${p}: ${tk(n)}`).join("\n");
    }
    return { t, src, link };
  }

  const at = d => new Date(d).toLocaleString("en-GB", { day: "numeric", month: "short", hour: "numeric", minute: "2-digit", hour12: true });
  function aReminders() {
    const l = (S.reminders || []).filter(r => !r.done).sort((a, b) => remDue(a) - remDue(b)), due = dueList().length, link = page("rem"), src = T("রিমাইন্ডার", "Reminders");
    if (!l.length) return { t: T("কোনো রিমাইন্ডার বাকি নেই।", "No open reminders."), src, link };
    return { t: T(`${l.length}টা রিমাইন্ডার আছে${due ? `, ${due}টার সময় হয়ে গেছে` : ""}।`, `${l.length} open reminder${l.length > 1 ? "s" : ""}${due ? `, ${due} due now` : ""}.`) + "\n" + l.slice(0, 5).map(r => `${at(remDue(r))}: ${r.title}`).join("\n"), src, link };
  }

  /* the app words its alerts in the interface language: ask for them in the language of the answer */
  /* the English of an app label, also while the menu is in Bangla */
  const eng = s => { const was = LANG; try { LANG = "en"; return tr(s); } finally { LANG = was; } };
  function alerts() { const was = LANG; try { LANG = lg; return sysAlerts().map(a => lg === "en" ? tr(a.t) : a.t); } finally { LANG = was; } }
  function aTodo() {
    const later = (S.reminders || []).filter(r => !r.done && remDue(r) > new Date() && iso(new Date(remDue(r))) === today()).sort((a, b) => remDue(a) - remDue(b));
    const o = [...dueList().map(r => r.title), ...later.map(r => `${at(remDue(r)).split(", ").pop()}: ${r.title}`), ...alerts()];
    return { t: o.length ? T("আজকের todo list:", "Today's to-do list:") + "\n" + o.slice(0, 10).map((x, i) => `${i + 1}. ${x}`).join("\n") : T("আজকের জন্য কোনো কাজ বাকি নেই।", "Nothing left to do today."), src: T("সতর্কতা ও রিমাইন্ডার", "Alerts and reminders"), link: page("rem") };
  }
  function aAttention() {
    const o = [...dueList().map(r => r.title), ...alerts()];
    return { mood: o.length ? "worried" : "cool", t: o.length ? T("এগুলো দেখা দরকার:", "These need attention:") + "\n" + o.slice(0, 6).map(x => "• " + x).join("\n") : T("জরুরি কিছু নেই, সব ঠিক আছে।", "Nothing urgent. All good."), src: T("সতর্কতা ও রিমাইন্ডার", "Alerts and reminders"), link: page("rem") };
  }

  const ROLE = { admin: ["অ্যাডমিন", "Admin"], boss: ["বস", "Boss"], staff: ["স্টাফ", "Staff"] };
  const roleName = () => T(...(ROLE[S.me.role] || [S.me.role, S.me.role]));
  async function aMine() {
    const t = today(), ch = S.cheques.filter(c => isMine(c) && String(c.at || "").length && iso(new Date(c.at)) === t), co = (await API.dcolRange(t, t)).filter(isMine), o = [...dueList().map(r => r.title), ...alerts()];
    const done = [ch.length && T(`চেক ${ch.length}টা (${tk(sumAmt(ch))})`, `${ch.length} cheque${ch.length > 1 ? "s" : ""} (${tk(sumAmt(ch))})`), co.length && T(`কালেকশন ${co.length}টা (${tk(sumAmt(co))})`, `${co.length} collection${co.length > 1 ? "s" : ""} (${tk(sumAmt(co))})`)].filter(Boolean);
    return { t: (done.length ? T("আজ আপনার এন্ট্রি: ", "Your entries today: ") + done.join(", ") + T("।", ".") : T("আজ আপনার নামে কোনো চেক বা কালেকশন এন্ট্রি নেই।", "You have no cheque or collection entries today.")) + "\n" + (o.length ? T("এগুলো বাকি:", "Still to do:") + "\n" + o.slice(0, 5).map(x => "• " + x).join("\n") : T("আর কোনো কাজ বাকি দেখছি না।", "I see nothing else left to do.")), src: T("আজকের এন্ট্রি ও সতর্কতা", "Today's entries and alerts"), link: page("rem") };
  }
  const daypart = () => { const h = new Date().getHours(); return h < 5 ? T("হ্যালো", "Hello") : h < 12 ? T("শুভ সকাল", "Good morning") : h < 17 ? T("শুভ দুপুর", "Good afternoon") : h < 20 ? T("শুভ সন্ধ্যা", "Good evening") : T("হ্যালো", "Good evening"); };
  /* first words of a sign-in: the name, then a brief that fits the role */
  async function welcome(back) {
    lg = reply(); let t = `${daypart()}, ${S.me.name}! ` + (back ? T("আবার স্বাগতম। আগের কথাগুলো উপরে আছে, সেখান থেকেই চলুন।", "Welcome back. Our earlier chat is above, so we can go on from there.") : T("আমি RAR-AI, আপনার নিজের assistant।", "I am RAR-AI, your own assistant."));
    try {
      if (S.me.role === "staff") t += "\n" + (await aMine()).t;
      else {
        const y = addDays(today(), -1), two = await API.dcolRange(y, today()), rows = two.filter(r => r.date === today()), prev = two.filter(r => r.date === y && r.status === "approved"), ok = rows.filter(r => r.status === "approved"), wait = rows.filter(r => r.status === "pending"), pe = S.cheques.filter(c => c.status === "Pending"), o = [...dueList().map(r => r.title), ...alerts()], n = o.length;
        t += "\n" + (rows.length ? "" : T(`আজ এখনো কোনো কালেকশন এন্ট্রি হয়নি, গতকাল Approved ছিল ${tk(sumAmt(prev))}। `, `No collection entered yet today; approved yesterday: ${tk(sumAmt(prev))}. `)) + T(`${rows.length ? `আজ Approved কালেকশন ${tk(sumAmt(ok))}` : ""}${wait.length ? `, Approve বাকি ${wait.length}টা` : ""}${rows.length ? "। " : ""}Pending চেক ${pe.length}টা।`, `${rows.length ? `Approved collection today: ${tk(sumAmt(ok))}` : ""}${wait.length ? `, ${wait.length} waiting for approval` : ""}${rows.length ? ". " : ""}Pending cheques: ${pe.length}.`) + (n ? T(` ${n}টা বিষয় দেখা দরকার:`, ` ${n} thing${n > 1 ? "s need" : " needs"} a look:`) + "\n" + o.slice(0, 3).map(x => "• " + x).join("\n") + (n > 3 ? T(`\nআরও ${n - 3}টা আছে।`, `\nand ${n - 3} more.`) : "") : "");
      }
    } catch (e) { console.warn("rarbot brief", e); }
    return t;
  }

  /* reminder draft: returns { title, due } or null. The hour words also decide am / pm. */
  function parseReminder(raw) {
    const q = clean(raw), now = new Date(); let day = null, h = null, mi = 0, m, exact = null;
    /* "চারটায়" -> "4 টা"; a bare "একটা" is the article "a", not one o'clock */
    const words = q.split(" ").map(w => { const b = w.replace(rx("(য়|র)$"), ""), n = NUMS[w] ?? NUMS[b]; return n === undefined || w === NC("একটা") ? w : b.endsWith(NC("টা")) ? n + NC(" টা") : String(n); }).join(" ");
    if ((m = words.match(rx("(\\d+) ?(?:টা )?(মিনিট|minutes?|mins?|ঘণ্টা|ঘন্টা|hours?|দিন|days?) ?(পরে|পর|later)"))) || (m = words.match(/\bin (\d+) (minutes?|mins?|hours?|days?)/))) {
      const n = Math.min(+m[1], 1000), d = new Date(now);
      if (rx("^(দিন|day)").test(m[2])) day = addDays(today(), n); else { rx("^(মিনিট|min)").test(m[2]) ? d.setMinutes(d.getMinutes() + n) : d.setHours(d.getHours() + n); exact = d; }
    } else if (rx("পরশু").test(q)) day = addDays(today(), 2);
    else if (rx("আগামীকাল|\\btomorrow\\b|\\bagamikal\\b").test(q) || has(q, "কাল", "কালকে", "kal", "kalke")) day = addDays(today(), 1);
    else { const w = when(q, true); if (w && w.from === w.to && w.from >= today()) day = w.from; }
    const part = [["ভোর|সকাল|\\bsokal|\\bmorning|\\d ?am\\b", 0], ["দুপুর|\\bdupur|\\bnoon", 2], ["বিকেল|বিকাল|\\bbikel|\\bafternoon", 1], ["সন্ধ্যা|\\bevening", 1], ["রাত|\\brat\\b|\\bnight|\\d ?pm\\b", 1]].find(([p]) => rx(p).test(q));
    if ((m = words.match(rx("(\\d{1,2})(?::(\\d{2}))? ?(?:টা|ta\\b|am\\b|pm\\b|o'?clock)"))) || (m = words.match(/\bat (\d{1,2})(?::(\d{2}))?\b/)) || (m = words.match(/\b(\d{1,2}):(\d{2})\b/))) {
      h = +m[1]; mi = +(m[2] || 0);
      if (part && part[1] === 1 && h < 12) h += 12; else if (part && part[1] === 2 && h < 6) h += 12; else if (part && part[1] === 0 && h === 12) h = 0;
      if (rx("রাত|night").test(q) && +m[1] === 12) h = 0;
      if (h > 23 || mi > 59) h = null;
    } else if (part) h = [9, 16, 13][part[1]] + (rx("সন্ধ্যা|evening").test(q) ? 2 : rx("রাত|night").test(q) ? 4 : 0);
    let due = exact;
    if (!due) { due = new Date((day || today()) + "T00:00:00"); due.setHours(h ?? 10, mi, 0, 0); if (h === null && day === today() && due <= now) { due = new Date(now); due.setHours(due.getHours() + 1); } if (due <= now && !day) due.setDate(due.getDate() + 1); }
    /* title = the sentence without the time and the "remind me" words */
    const W = "(?=$|[\\s,।.!?])", B = "(?:^|(?<=[\\s,।]))";
    const title = NC(raw).replace(rx("(করা|ওয়া|ানো)র\\s+কথা"), "$1 ").replace(rx("^\\s*(please\\s+)?(remind me|set a reminder|add a reminder)( to\\b| for\\b| about\\b)?"), " ")
      .replace(new RegExp(NC(`${B}(আমাকে|আমারে|একটা|একটি|দয়া করে|প্লিজ|please)${W}`), "gi"), " ")
      .replace(new RegExp(NC(`(কথা\\s+)?(মনে করিয়ে|মনে করায়ে|মনে করাবে|মনে করিও|স্মরণ করিয়ে)(\\s*(দিও|দেবে|দিবে|দিয়ো|দিন|দাও|দেবেন|দিবেন))?|(রিমাইন্ডার|reminder)(\\s*(দিও|দাও|দিন|সেট|set|লাগাও|রাখো|করো|কর|যোগ|বানাও|dao|dio|den))*|mone (koriye|korie) (dio|dao|den|diben)`), "gi"), " ")
      .replace(new RegExp(NC(`${B}(আগামীকাল|আজকে|আজ|কালকে|কাল|পরশু|tomorrow|today|agamikal|kalke|kal)${W}`), "gi"), " ")
      .replace(new RegExp(NC(`${B}(ভোর|সকাল|দুপুর|বিকেল|বিকাল|সন্ধ্যা|সন্ধ্যে|রাত|sokal|bikel|dupur)(ে|বেলা|বেলায়|e)?${W}|\\b(in the )?(morning|afternoon|evening)\\b`), "gi"), " ")
      .replace(new RegExp(NC(`${B}(at\\s+)?([\\d০-৯]{1,2}([:.][\\d০-৯]{2})?|${Object.keys(NUMW).join("|")})\\s*(টায়|টার|টা|য়|ta|tay|am|pm|o'?clock)${W}|\\bat\\s+\\d{1,2}(:\\d{2})?\\b`), "gi"), " ")
      .replace(new RegExp(NC(`${B}(in\\s+)?([\\d০-৯]+|${Object.keys(NUMW).join("|")})\\s*(মিনিট|ঘণ্টা|ঘন্টা|দিন|minutes?|mins?|hours?|days?)(\\s*(পরে|পর|later))?${W}`), "gi"), " ")
      .replace(/[।.!?]+\s*$/, "").replace(/\s+/g, " ").replace(/^[\s,:-]+|[\s,:-]+$/g, "").replace(rx("^(যে|to)\\s+|\\s+(যে|for|to)$"), "").trim().slice(0, 120);
    return { title, due: due.toISOString() };
  }

  const page = (...ks) => ks.find(k => allowed().includes(k)) || null;
  const pname = k => lg === "en" ? eng(ROUTES[k].t) : ROUTES[k].t;
  const NAV = [["rem", "রিমাইন্ডার|\\breminder"], ["dcol", "কালেকশন এন্ট্রি|collection entry"], ["drep", "কালেকশন রিপোর্ট|collection report"], ["dsum", "কালেকশন|\\bcollection"], ["closing", "ক্লোজিং|\\bclosing"], ["entry", "চেক পোস্টিং|চেক এন্ট্রি|cheque (posting|entry)"], ["books", "চেক বই|cheque book"], ["status", "চেক স্ট্যাটাস|cheque status"], ["cheques", "চেক|\\bcheque|\\bcheck"], ["crep", "ব্যাংক|\\bbank"], ["cashsum", "ক্যাশ সামারি|cash summary"], ["cash", "ক্যাশ|\\bcash"], ["accounts", "অ্যাকাউন্ট|একাউন্ট|\\baccounts?"], ["dparty", "পার্টি|\\bpart(y|ies)"], ["pl", "লাভ|\\bprofit"], ["settings", "সেটিং|\\bsetting"], ["dash", "ড্যাশবোর্ড|হোম|\\bdashboard|\\bhome"]];
  const TOPIC = { dash: "att", closing: "bank", crep: "bank", reports: "bank", accounts: "bank", entry: "chq", status: "chq", cheques: "chq", books: "chq", dcol: "col", dsum: "col", drep: "col", rem: "rem", cash: "cash", cashchk: "cash", cashsum: "cash", cashrep: "cash" };
  const RUN = { cash: aCash, dep: aDeposit, bank: aBank, chq: aCheque, col: aCollection, rem: aReminders, att: aAttention, todo: aTodo };
  const canDo = () => T("আমি এগুলো পারি:\n• ব্যাংক ব্যালেন্স, Cash খাতা, চেক, কালেকশন আর রিমাইন্ডারের হিসাব বলা\n• কোনো পেজ খুলে দেওয়া\n• রিমাইন্ডারের খসড়া করা, আপনি Approve করলে সেভ হয়", "I can:\n• tell you bank balances, the Cash Book, cheques, collections and reminders\n• open a page\n• draft a reminder, saved once you press Approve");

  /* "আমি collection টা বিকেলে update করবো" tells a plan, it asks nothing: agree and offer a reminder. The draft is saved only on Approve. */
  function planned(raw) {
    if (/[?？]/.test(raw)) return null;
    const WILL = "(করবো|করব|দিবো|দিব|দেবো|দেব|পাঠাবো|পাঠাব|লিখবো|লিখব|বসাবো|বসাব|তুলবো|তুলব|আনবো|আনব|যাবো|যাব|মিলাবো|মিলাব|দেখবো|দেখব|ফেলবো|ফেলব|রাখবো|রাখব|korbo|dibo|debo|pathabo|dekhbo)";
    const part = raw.split(/[।!\n…]+|\.{2,}|\.\s/).map(s => s.trim()).filter(Boolean).find(s => { const c = clean(s); return (rx(`(^| )${WILL}$`).test(c) || /\bi('ll| will| am going to) /i.test(s)) && !rx("(^| )(কি|কী|কত|কবে|কখন|কোথায়|কোন|কোনটা|কীভাবে|কিভাবে|কেন|how|what|when|why|which|ki|kivabe)( |$)").test(c); });
    if (!part) return null;
    const timed = when(part, true) || rx("ভোর|সকাল|দুপুর|বিকেল|বিকাল|সন্ধ্যা|রাত|\\bbikel|\\bsokal|\\bmorning|\\bafternoon|\\bevening|\\btonight|tomorrow|কাল|পরশু|\\d ?(টা|ta|am|pm)|(মিনিট|ঘণ্টা|ঘন্টা) পর").test(clean(part));
    const hi = T(`ঠিক আছে, ${S.me.name}।`, `All right, ${S.me.name}.`);
    if (!timed) return { t: hi + T(" মনে করিয়ে দিতে হলে সময়টা বলুন, যেমন: বিকেল ৪টায় করবো।", " If you want a reminder, tell me the time, for example: I will do it at 4 pm.") };
    const r = parseReminder(part);
    r.title = r.title.replace(rx("^(আমি|আমরা|ami|i'll|i will|i am going to)\\s+"), "").replace(rx("\\s+(করবো|করব|korbo)$"), NC(" করা")).replace(rx("\\s+(দিবো|দিব|দেবো|দেব)$"), NC(" দেওয়া")).trim();
    if (!r.title) return { t: hi };
    return { t: hi + "\n" + T(`তখন মনে করিয়ে দেব? খসড়া:\n${r.title}\n${at(r.due)}\nApprove চাপলে সেভ হবে।`, `Shall I remind you then? Draft:\n${r.title}\n${at(r.due)}\nPress Approve to save it.`), draft: r };
  }

  /* RAR-AI answers from the notes Ruhul shared with the bots. Its text is shown as text; it never opens, saves or drafts anything. */
  const okKey = () => "nabiad_bot_ai_" + uid;
  async function askAI(raw) {
    const no = (bn, en) => ({ t: T(bn, en), mood: "confused" }), none = () => no("এটা এখনো জানি না। কী কী পারি জানতে \"সাহায্য\" লিখুন।", "I cannot answer that yet. Type \"help\" to see what I can do.");
    if (DEMO || S.viewAs || !["admin", "boss", "staff"].includes(S.me.role) || [...raw].length > 500) return none();
    if (!store.get("localStorage", okKey())) return { t: T("জানি না। RAR-AI-কে জিজ্ঞেস করব? হ্যাঁ বললে এখন থেকে না-জানা প্রশ্ন সরাসরি বাইরের AI-এর কাছে যেতে পারে।", "I do not know. Ask RAR-AI? If yes, from now on questions I cannot answer may go straight to an outside AI."), ask: raw };
    let r = null; try { r = (await sb.functions.invoke("rar-ai-ask", { body: { question: raw, lang: lg } })).data; } catch { }
    if (r?.status === "answer" && r.answer) return { t: String(r.answer).slice(0, 4000), src: "RAR-AI · note: " + r.note };
    if (r?.status === "private") return no("এই প্রশ্নে টাকা, নম্বর বা party-র নাম আছে, তাই AI-এর কাছে পাঠাইনি।", "This question has an amount, a number or a party name, so I did not send it to the AI.");
    if (r?.status === "busy") return { t: T("RAR-AI এখন ব্যস্ত। একটু পরে আবার জিজ্ঞেস করুন।", "RAR-AI is busy. Please ask again in a moment."), mood: "sad" };
    if (r?.status === "limit") return no("RAR-AI-এর আজকের প্রশ্নের সীমা শেষ। কাল আবার পারব।", "RAR-AI has reached today's limit. I can ask again tomorrow.");
    if (r?.status === "unknown") return no("এটা আমার জানা নেই, RAR-AI-এর note-এও নেই। কী কী পারি জানতে \"সাহায্য\" লিখুন।", "I do not know this, and RAR-AI's notes do not have it either. Type \"help\" to see what I can do.");
    return r?.status === "off" ? no("RAR-AI আপনার জন্য এখনো চালু হয়নি।", "RAR-AI is not switched on for you yet.") : none();
  }

  /* "কোন দুইটা বিষয়?" / "kon dui ta bisoy?" asks about the bot's own "needs a look", so it counts only while that is among the bot's latest messages */
  function whichOnes(q) {
    if (q.split(" ").length > 8) return false;
    const N = "( (দুই|দুইটা|দুটো|দুটা|dui|duita|duto|two|ta+|টা|গুলো|গুলা|gulo|gula|\\d+ ?(টা|টি|ta+|ti)?))*", ASK = "(^| )(কোন|কোনটা|কোনগুলো|কোনগুলা|কী কী|কি কি|kon|konta|kongulo|kongula|ki ki|which|what)" + N;
    if (rx(ASK + "( |$)").test(q) && rx("দেখা দরকার|dekha dorkar|needs? (a look|attention)").test(q)) return true;
    return rx(ASK + "( (বিষয়|bis+h?[oa]?[iy]|bishoy)(গুলো|গুলা|টা|gulo|gula|ta)?| (things?|ones?|items?))?( (সেগুলো|ওগুলো|segulo|ogulo|are they|are those|বলো|বলুন|bolo|bolun))?$").test(q)
      && msgs.filter(m => !m.me).slice(-6).some(m => rx("দেখা দরকার|a look|need attention").test(NC(m.t)));
  }

  /* "ekon bolen", "আবার বলো": the last real question once more */
  const REDO = "^((এখন|এবার|আবার|তাহলে|ekh?on|ebar|abar|tahole|now|ok) )*(বলেন|বলুন|বলো|বল|bolen|bolun|bolo|bol|tell me|say it|answer)( (এখন|এবার|আবার|ekh?on|ebar|abar|now|again))*$";
  const WIPE = "(chat|চ্যাট|আলাপ|history).*(clear|ক্লিয়ার|মুছ|\\bmuch[eo]|delete|ডিলিট)|(clear|delete|মুছ|\\bmuch[eo]).*(chat|চ্যাট|আলাপ|history)";
  async function answer(raw) {
    if (rx(REDO).test(clean(raw))) {
      const m = msgs.filter(m => m.me && !rx(REDO + "|" + WIPE).test(clean(m.t))).pop();
      if (!m) return { t: T("কী বলব, একটু লিখে দিন।", "Tell me what you would like to know.") };
      raw = m.t;
    }
    const q = clean(raw), want = tongue(q); if (want) reply(want); lg = reply();
    if (want && !more(q)) return { t: T("ঠিক আছে, এখন থেকে বাংলায় বলব।", "All right, I will answer in English from now on. To change back, say \"বাংলায় বলো\".") };
    if (rx("মনে করিয়ে|মনে করাবে|মনে করিও|স্মরণ করিয়ে|\\bremind me|mone kor|(রিমাইন্ডার|reminder) ?(দাও|দিন|দিও|সেট|লাগাও|যোগ|বানাও|dao|dio)|(set|add) a reminder").test(q)) {
      const r = parseReminder(raw);
      if (!r.title) return { t: T("কী মনে করাতে হবে সেটাও বলুন। যেমন: কাল সকাল ১০টায় চেক জমা দেওয়ার কথা মনে করিয়ে দিও।", "Tell me what to remind you about. For example: remind me tomorrow at 10 am to deposit the cheque.") };
      if (new Date(r.due) <= new Date()) return { t: T(`${at(r.due)} পেরিয়ে গেছে। নতুন সময় দিয়ে আবার বলুন।`, `${at(r.due)} has already passed. Please ask again with a new time.`) };
      return { t: T(`রিমাইন্ডারের খসড়া:\n${r.title}\n${at(r.due)}\nApprove চাপলে সেভ হবে।`, `Reminder draft:\n${r.title}\n${at(r.due)}\nPress Approve to save it.`), draft: r };
    }
    if (rx("^(approve|অ্যাপ্রুভ|এপ্রুভ|অনুমোদন|ok|okay|হ্যাঁ|yes)( (করো|করুন|কর|দাও|it))?$").test(q)) return { t: T("সেভ করতে chat-এ খসড়ার নিচের Approve বাটন চাপুন। কথায় বা লিখে Approve হয় না।", "To save, press the Approve button under the draft in the chat. Approval by voice or text is not accepted.") };
    if (rx("খোলো|খুলে|খুলুন|নিয়ে যাও|নিয়ে চলো|যেতে চাই|\\bopen\\b|\\bgo to\\b|\\bkholo\\b|\\bkhulo\\b").test(q)) {
      const k = (NAV.find(([k, p]) => rx(p).test(q)) || [])[0];
      if (k && !allowed().includes(k)) return { t: T("এই পেজ দেখার অনুমতি আপনার নেই।", "You do not have access to this page.") };
      if (k) return { t: T(`${pname(k)} পেজ খুলছি।`, `Opening ${pname(k)}.`), go: k };
    }
    if (q.split(" ").length <= 7 && rx(WIPE).test(q)) return { t: T("আপনার এই chat-এর সব লেখা মুছে দেব? আর ফেরত আনা যাবে না।", "Delete everything in your chat with me? It cannot be brought back."), wipe: 1 };
    const plan = planned(raw); if (plan) return plan;
    const here = rx("এই (পেজ|পাতা|পৃষ্ঠা|page)|এখানে|কোথায় আছি|this page|where am i|what.?s here").test(q);
    if (here) {
      const k = TOPIC[CUR], r = k ? await RUN[k](k === "chq" || k === "cash" ? "pending" : "") : { t: T("এই পেজের হিসাব আমি এখনো পড়তে শিখিনি।", "I cannot read this page's figures yet.") };
      topic = k || topic; return { ...r, t: T(`আপনি ${pname(CUR)} পেজে আছেন।`, `You are on ${pname(CUR)}.`) + "\n" + r.t, link: null };
    }
    if (rx("আমি কে|আমার নাম|আমাকে চেনো|আমাকে চিনো|\\bwho am i\\b|\\bmy name\\b").test(q)) return { t: T(`আপনি ${S.me.name}, এই app-এ আপনার role ${roleName()}। আমি শুধু আপনার নিজের chat দেখি, অন্য কারও না।`, `You are ${S.me.name}, signed in as ${roleName()}. I only see your own chat, nobody else's.`) };
    if (rx("^(ধন্যবাদ|থ্যাংক|থ্যাঙ্ক|thanks?|thank you|dhonnobad)").test(q)) return { t: T(`আপনাকেও ধন্যবাদ, ${S.me.name}। আর কিছু লাগলে বলুন।`, `You are welcome, ${S.me.name}. Anything else?`), mood: "love" };
    if (rx("(কেমন|kemon) (আছ|ach)|how are you").test(q)) return { t: T(`ভালো আছি, ${S.me.name}। বলুন, কোন কাজটা আগে দেখব?`, `I am fine, ${S.me.name}. What shall we look at first?`) };
    if (rx("আমার (আজকের )?(কাজ|এন্ট্রি|entry|kaj)|আমি আজ|আজ আমি|\\bmy (work|entries|tasks?|day)\\b|what did i|amar (ajker )?(kaj|entry)").test(q)) return aMine();
    let k = rx("রিমাইন্ডার|\\breminders?\\b").test(q) ? "rem" : rx("চেক|\\bcheques?\\b|\\bchecks?\\b").test(q) ? "chq" : rx("জমা|ডিপোজিট|\\bdeposit|\\bjoma\\b").test(q) || (rx("কালেকশন|কালেকসন|আদায়|\\bcollections?\\b").test(q) && rx("ব্যাংক|ব্যাঙ্ক|অ্যাকাউন্ট|একাউন্ট|\\bbanks?\\b|\\baccounts?\\b").test(q)) ? "dep" : rx("কালেকশন|কালেকসন|আদায়|\\bcollections?\\b").test(q) ? "col" : rx("ক্যাশ|নগদ|\\bcash\\b").test(q) ? "cash"
      : rx("ব্যাংক|ব্যালেন্স|ব্যালান্স|\\bbank|\\bbalance|ক্লোজিং|\\bclosing").test(q) || BANKS.some(([p]) => rx(p).test(q)) || S.accounts.some(a => q.replace(/[\s-]/g, "").includes(a.code.toLowerCase().replace(/[\s-]/g, ""))) ? "bank"
      : rx("\\bto.?do\\b|টুডু|টু ডু|(কাজের|কাজ).*(লিস্ট|তালিকা|\\blist)").test(q) ? "todo" : whichOnes(q) || rx("জরুরি|\\bjoruri|সতর্কতা|আজকের কাজ|কী কাজ|কি কাজ|\\burgent|\\balerts?\\b|attention").test(q) ? "att" : null;
    if (!k && topic && q.split(" ").length <= 8 && (when(q) || CST.some(([, p]) => rx(p).test(q)))) k = topic;
    if (k) { topic = k; return RUN[k](q); }
    const face = q.split(" ").length <= 6 && Object.keys(FACES).reverse().find(k => rx(FACES[k][2]).test(q));
    if (face && rx("(^| )(মুখ|ফেস|চেহারা|দেখাও|দেখান|করো|করে|দাও|হও|হাসো|face|show|make|be|look|expression|এক্সপ্রেশন)( |$)").test(q)) return { t: T(`এই যে দেখুন: ${FACES[face][0]}।`, `Here you go: ${FACES[face][1]}.`), mood: face };
    if (rx("মন খারাপ|মন ভালো (নেই|না)|\\bi am sad").test(q)) return { t: T(`শুনে খারাপ লাগছে, ${S.me.name}। একটু বিরতি নিন। কোন কাজ বাকি জানতে চাইলে আমাকে বলুন।`, `Sorry to hear that, ${S.me.name}. Take a short break; ask me when you want to see what is left to do.`), mood: "sad" };
    if (rx("^(হা ?হা|হে ?হে|ha ?ha|he ?he|lol|😂|🤣)").test(q)) return { t: T("হা হা!", "Ha ha!"), mood: "laugh" };
    if (rx("বাজে|ফালতু|বোকা|গাধা|\\bstupid|\\buseless|\\bidiot|bad bot").test(q)) return { t: T(`দুঃখিত, ${S.me.name}। কোথায় ভুল হয়েছে বলুন, আবার দেখছি।`, `Sorry, ${S.me.name}. Tell me what went wrong and I will look again.`), mood: "sad" };
    if (q.split(" ").length <= 8 && rx("ভালোবাসি|ভালবাসি|সুন্দর|দারুণ|চমৎকার|সাবাস|শাবাশ|কিউট|^বাহ|love you|good (job|bot)|well done|\\b(great|awesome|cute|nice)\\b").test(q)) return { t: T(`ধন্যবাদ, ${S.me.name}! শুনে ভালো লাগল।`, `Thank you, ${S.me.name}! That is nice to hear.`), mood: "love" };
    if (rx("^(hi|hello|hey|হাই|হ্যালো|হেলো|সালাম|আসসালামু|assalam|salam)").test(q)) return { t: `${daypart()}, ${S.me.name}! ` + T("বলুন, কী দেখব?", "What shall I look at?") };
    if (rx("কী পারো|কি পারো|কী পারেন|সাহায্য|\\bhelp\\b|what can you do").test(q)) return { t: canDo() };
    return askAI(raw);
  }

  /* ---------- 2. view ---------- */
  /* @look */
  const { W, H, IC, svg, FACES, robot, wear, COLORS, dye, BOTCSS, PICKCSS, mk } = LOOK;
  const host = document.createElement("div"); host.id = "rarbot"; host.hidden = true;
  const root = host.attachShadow({ mode: "open" });
  root.innerHTML = `<style>${BOTCSS}
${LOOK.CSS}
</style>${LOOK.html({ max: 1000 })}`;
  const el = id => root.getElementById(id), bot = el("bot"), chat = el("chat"), voice = el("voice"), tip = el("tip"), log = el("log");
  /* the page's own keyboard shortcuts and smooth wheel must not react to typing or scrolling in here */
  ["keydown", "keyup", "keypress", "wheel"].forEach(t => root.addEventListener(t, e => e.stopPropagation()));

  /* ---------- 2b. mood and colour ---------- */
  /* what the bot is doing decides its face; a feeling (fx) from an answer or a touch shows for a few seconds, then the smile returns */
  let fx = null, fxT = 0, nap = 0, taps = [];
  const mood = () => bot.classList.contains("drag") ? "surprised" : busy ? "think" : fx || (Hold.live || (mode === "voice" && V.on && !bot.classList.contains("say")) ? "listen" : nap ? "sleepy" : "smile");
  const look = () => { const k = mood(); wear(bot, k); wear(el("av"), k); }, tintBot = c => { dye(bot, c); dye(el("av"), c); };
  function feel(k, ms = 6000) { fx = FACES[k] ? k : null; clearTimeout(fxT); if (fx) fxT = setTimeout(() => { fx = null; look(); }, ms); look(); }
  el("av").onclick = () => feel(["wink", "happy", "love", "cool", "excited"][Math.floor(Math.random() * 5)], 3000);
  /* three quiet minutes and it dozes off; any touch or key wakes it */
  let napT = 0; const awake = () => { clearTimeout(napT); napT = setTimeout(() => { nap = 1; look(); }, 180000); if (nap) { nap = 0; look(); } };
  ["pointerdown", "keydown"].forEach(e => addEventListener(e, awake, { capture: true, passive: true }));
  /* the colour is each user's own choice and stays on this device */
  const lookKey = () => "nabiad_bot_look_" + uid, colour = () => LOOK.hex(store.get("localStorage", lookKey())?.c);

  /* the bot's part of the Settings page (Admin, Boss and Staff): app.js leaves an empty #st-bot there */
  function settings(box) {
    box.hidden = Keep.on !== uid || !uid; if (box.hidden || box.shadowRoot) return;
    const sh = box.attachShadow({ mode: "open" });
    sh.innerHTML = `<style>${BOTCSS}${PICKCSS}
:host{display:block;padding:10px 0;border-bottom:1px solid var(--line2);font:400 14px/1.4 var(--font);color:var(--txt)}:host([hidden]){display:none}*{box-sizing:border-box}
#g{display:flex;gap:14px;align-items:center}b{font-weight:700}small{display:block;color:var(--mut);font-size:13px}:focus-visible{outline:2px solid var(--pri);outline-offset:2px}</style>
<div id="g" class="${PREFS.reduceMotion ? "still" : ""}"><button id="p" type="button">${robot()}<span></span></button><div><b>${bi("RAR-AI bot-এর রং", "RAR-AI bot colour")}</b><small>${bi("শুধু আপনার জন্য, এই ডিভাইসে। Bot-এ চাপলে তার মুখগুলো দেখা যাবে।", "Only for you, on this device. Press the bot to see its faces.")}</small><div id="c" role="group" aria-label="${bi("Bot-এর রং", "Bot colour")}"></div></div></div>`;
    LOOK.picker({ preview: sh.getElementById("p"), group: sh.getElementById("c"), t: bi, get: colour, set: v => { store.set("localStorage", lookKey(), { c: v }); tintBot(v); }, pressed: () => feel("happy", 2500) });
  }

  let greeted = false, tipOn = false, tipT = 0, mode = "idle", pos = { x: 1, y: .62 }, unread = 0, moved = false, msgs = [], uid = null, busy = 0;
  { const p = store.get("localStorage", "nabiad_bot_pos"); if (p && p.x >= 0 && p.x <= 1 && p.y >= 0 && p.y <= 1) { pos = p; moved = true; } }
  const logKey = () => "nabiad_bot_log_" + uid;

  /* ---------- 3a. where the chat is kept ---------- */
  /* Live rows go to the server one after another, so they keep their order. m.un = not on the server yet; it is tried again
     with the next line or when the internet is back. Nothing of a live chat is written to this device. */
  const Keep = {
    on: null, tail: Promise.resolve(),          // on: the user whose chat is loaded
    meta: m => Object.fromEntries(["v", "src", "link", "draft", "done", "hi"].filter(k => m[k] && m[k] !== "wait").map(k => [k, m[k]])),
    async load(id) {
      if (DEMO) return store.get("localStorage", logKey()) || [];
      const { data, error } = await sb.from("bot_messages").select("id,who,body,meta,at").eq("user_id", id).order("seq", { ascending: false }).limit(100);
      if (error) throw error;
      return data.reverse().map(r => ({ ...r.meta, id: r.id, me: r.who === "me" ? 1 : 0, t: r.body, at: r.at }));
    },
    put(m) {
      if (DEMO) return; m.id = crypto.randomUUID(); m.un = 1; this.flush();
    },
    flush() {
      const who = uid, list = msgs;
      this.tail = this.tail.then(async () => {
        for (const m of list.filter(x => x.un)) {
          if (uid !== who || S.me?.id !== who) return;
          const meta = this.meta(m), { error } = await sb.from("bot_messages").upsert({ id: m.id, who: m.me ? "me" : "bot", body: m.t.slice(0, 6000), meta }, { onConflict: "id", ignoreDuplicates: true });
          if (error) throw error;
          m.un = 0; if (JSON.stringify(meta) !== JSON.stringify(this.meta(m))) this.mark(m);
        }
      }).catch(e => console.warn("rarbot chat", e.message || e)).then(() => { if (uid === who) draw(); });
    },
    /* after the lines still on their way, so that none of them arrives late */
    clear(who) {
      if (DEMO) return Promise.resolve(true);
      return this.tail = this.tail.then(async () => { if (uid !== who) return false; const { error } = await sb.from("bot_messages").delete().eq("user_id", who); if (error) throw error; return true; }).catch(e => { console.warn("rarbot chat", e.message || e); return false; });
    },
    /* a draft was approved or discarded */
    mark(m) {
      if (DEMO || m.un || !m.id) return; const who = uid;
      this.tail = this.tail.then(async () => { if (uid !== who) return; const { error } = await sb.from("bot_messages").update({ meta: this.meta(m) }).eq("id", m.id); if (error) throw error; }).catch(e => console.warn("rarbot chat", e.message || e));
    }
  };
  const clock = s => { const d = new Date(s); if (isNaN(d)) return s; const t = d.toLocaleTimeString("en-US", { hour: "numeric", minute: "2-digit" }); return iso(d) === today() ? t : `${d.toLocaleDateString("en-GB", { day: "numeric", month: "short" })}, ${t}`; };

  function area() { const v = window.visualViewport, w = document.documentElement.clientWidth; return v && v.scale === 1 && innerHeight - v.height > 120 ? { w, h: v.height, t: v.offsetTop, kb: true } : { w, h: innerHeight, t: 0, kb: false }; }
  function place() {
    const { w, h, t: top, kb } = area(), full = kb && mode === "chat", x = 8 + pos.x * (w - W - 16), y = 8 + pos.y * (h - H - 16);
    bot.style.visibility = full ? "hidden" : ""; bot.style.left = x + "px"; bot.style.top = top + y + "px";
    for (const p of [chat, voice, tip]) {
      if (p.hidden) continue;
      const small = w < 600;
      if (p === chat) { p.style.width = (full ? w - 16 : Math.min(352, w - 24)) + "px"; p.style.height = (full ? h - 16 : Math.min(490, small ? Math.max(y, h - y - H) - 16 : h - 24)) + "px"; }
      if (p === voice) p.style.width = Math.min(270, w - W - 32) + "px";
      const pw = p.offsetWidth, ph = p.offsetHeight, toRight = x + W / 2 < w / 2; let l, tp;
      if (p === chat && small) { l = x + W / 2 - pw / 2; tp = y > h - y - H ? y - ph - 8 : y + H + 8; }
      else { l = toRight ? x + W + 8 : x - pw - 8; tp = y + H / 2 - ph / 2; }
      p.style.left = clamp(l, 8, Math.max(8, w - pw - 8)) + "px"; p.style.top = top + clamp(tp, 8, Math.max(8, h - ph - 8)) + "px";
    }
  }

  function bubble(m) {
    const say = (b, e) => isBn(m.t) ? b : e;   /* the buttons speak the language of their message */
    const d = mk("div", "m" + (m.me ? " me" : "")); d.lang = isBn(m.t) ? "bn" : "en"; if (m.at) d.title = clock(m.at);
    d.append(LOOK.body(m.t));
    const note = [m.v && say("Voice থেকে", "By voice"), m.src, m.un && !navigator.onLine && say("এখনো server-এ সেভ হয়নি", "not saved on the server yet")].filter(Boolean).join(" · "); if (note) d.append(mk("small", "", note));
    const ac = document.createElement("div"); ac.className = "ac";
    const btn = (label, fn, cls = "") => { const b = document.createElement("button"); b.type = "button"; b.className = "bt " + cls; b.textContent = label; if (fn) b.onclick = fn; else b.disabled = true; ac.append(b); };
    if (m.draft) {
      if (m.done === "ok") btn(say("✓ সেভ হয়েছে", "✓ Saved")); else if (m.done === "no") btn(say("বাতিল করা হয়েছে", "Discarded")); else if (m.done === "wait") btn(say("সেভ হচ্ছে…", "Saving…"));
      else { btn("Approve", () => approve(m), "pri"); btn(say("বাতিল", "Discard"), () => { m.done = "no"; Keep.mark(m); draw(); }); }
    }
    if (m.ask && m === msgs.at(-1)) btn(say("RAR-AI-কে জিজ্ঞেস করুন", "Ask RAR-AI"), () => { const q = m.ask; delete m.ask; store.set("localStorage", okKey(), 1); again(q); }, "pri");
    if (m.wipe && m === msgs.at(-1)) { btn(say("মুছে দিন", "Delete"), () => wipe(m), "pri"); btn(say("না", "No"), () => { delete m.wipe; draw(); }); }
    const to = m.draft && m.done === "ok" ? "rem" : m.link;
    if (to && ROUTES[to] && allowed().includes(to)) btn(say(`${ROUTES[to].t} খুলুন`, `Open ${eng(ROUTES[to].t)}`), () => { location.hash = "#/" + to; });
    if (ac.childNodes.length) d.append(ac);
    return d;
  }
  const smooth = () => !PREFS.reduceMotion && !matchMedia("(prefers-reduced-motion:reduce)").matches;
  const List = LOOK.chatLog({ log, down: el("down"), bubble, smooth, day: t => iso(t) === today() ? bi("আজ", "Today") : t.toLocaleDateString("en-GB", { day: "numeric", month: "short" }), typing: () => bi("উত্তর লিখছে", "Writing an answer") });
  const drawLog = () => List.draw(msgs, busy);
  const ends = LOOK.chips(el("chips"), el("cw"), el("nl"), el("nr"), smooth);
  let drawnKey = "";
  function draw() {
    if (!S.me) return;
    el("w").classList.toggle("still", !!PREFS.reduceMotion);
    chat.hidden = mode !== "chat"; voice.hidden = mode !== "voice"; tip.hidden = !tipOn || mode !== "idle";
    bot.classList.toggle("live", mode === "voice" && V.on); look(); voice.classList.toggle("on", V.on); el("n").hidden = !unread; el("n").textContent = unread;
    bot.setAttribute("aria-expanded", mode === "chat"); bot.setAttribute("aria-label", bi("RAR-AI bot। চাপলে chat খোলে, arrow key দিয়ে সরানো যায়।", "RAR-AI bot. Press to open the chat, use the arrow keys to move it."));
    chat.setAttribute("aria-label", "RAR-AI chat"); voice.setAttribute("aria-label", "RAR-AI voice");
    const was = lg; lg = LANG; tip.textContent = `${daypart()}, ${S.me.name}! ` + (moved ? bi("কিছু লাগলে আমাকে চাপুন।", "Press me if you need anything.") : bi("আমাকে টেনে যেকোনো জায়গায় নিন। চাপলে chat খুলবে।", "Drag me anywhere. Press to chat."));
    lg = was; el("who").textContent = bi(`${S.me.name}-এর assistant`, `${S.me.name}'s assistant`);
    el("ctx").textContent = bi("দেখছে: ", "Looking at: ") + (ROUTES[CUR] ? bi(ROUTES[CUR].t, tr(ROUTES[CUR].t)) : "") + " · beta";
    for (const [id, l] of [["x", bi("বন্ধ", "Close")], ["down", bi("শেষ বার্তায় যান", "Go to the last message")], ["av", bi("RAR-AI-এর মুখ", "RAR-AI's face")]]) { el(id).title = l; el(id).setAttribute("aria-label", l); }
    el("q").placeholder = bi("এখানে লিখুন…", "Type here…"); el("q").setAttribute("aria-label", bi("বার্তা", "Message"));
    el("open").textContent = bi("Chat দেখুন", "Open chat"); el("off").textContent = bi("Voice বন্ধ", "End voice"); el("again").textContent = bi("আবার বলুন", "Speak again"); el("again").hidden = V.on || !V.can(); el("vl").textContent = V.lang === "bn" ? "বাংলা → EN" : "EN → বাংলা"; el("vl").hidden = !V.can();
    el("vl").setAttribute("aria-label", V.lang === "bn" ? "শুনছে বাংলায়, English-এ বদলান" : "Listening in English, switch to Bangla");
    Hold.face();
    if (mode === "chat") {
      const key = LANG + JSON.stringify(msgs) + busy;
      if (key !== drawnKey) {
        drawnKey = key; place(); drawLog();
      }
      const c = el("chips"), staff = S.me.role === "staff", qs = bi([staff ? "আমার আজকের কাজ?" : "কোন কাজ জরুরি?", "এই পেজে কী আছে?", "ব্যাংক ব্যালেন্স কত?", "আজকের কালেকশন কত?", "Pending চেক কয়টা?"], [staff ? "My work today?" : "Anything urgent?", "What's on this page?", "Bank balance?", "Today's collection?", "Pending cheques?"]);
      if (c.dataset.l !== LANG + uid) { c.dataset.l = LANG + uid; c.textContent = ""; qs.forEach(q => { const b = document.createElement("button"); b.type = "button"; b.textContent = q; b.onclick = () => send(q); c.append(b); }); c.scrollLeft = 0; }
    }
    place(); if (mode === "chat") ends(); if (DEMO && Keep.on === uid) store.set("localStorage", logKey(), msgs);
  }
  function add(m) { m = { at: new Date().toISOString(), ...m }; msgs.push(m); Keep.put(m); if (msgs.length > 100) msgs.shift(); if (mode !== "chat") unread++; draw(); return m; }

  /* one answer at a time: each has its own language (lg) and subject (topic) */
  let turn = Promise.resolve();
  const inTurn = f => { const p = turn.then(f); turn = p.catch(() => { }); return p; };
  const again = q => send(q, false, true);   /* the question is already in the chat */
  async function send(text, byVoice, asked) {
    const who = uid; if (!asked) add({ me: 1, t: text, v: byVoice ? 1 : 0 }); busy++; draw();
    let r; try { r = await inTurn(() => answer(text)); } catch (e) { console.error("rarbot", e); r = { mood: "sad", t: bi("হিসাবটা পড়া যায়নি। একটু পরে আবার চেষ্টা করুন।", "I could not read the figures. Please try again.") }; }
    busy--; if (uid !== who) return null;
    const { go: to, mood: fm, ...m } = r; feel(fm || "happy"); add({ ...m, v: byVoice ? 1 : 0 });
    if (to) { if (DIRTY) add({ t: bi("এই পেজে সেভ না করা লেখা আছে, তাই আমি পেজ বদলাইনি।", "This page has unsaved changes, so I did not leave it."), link: to }); else location.hash = "#/" + to; }
    return r;
  }

  /* the whole chat of the signed-in user, only after the press; the server allows only the user's own rows. hi: no second welcome today */
  async function wipe(m) {
    const who = uid; delete m.wipe; busy++; draw(); const ok = await Keep.clear(who); busy--; if (uid !== who) return;
    if (ok) { msgs = []; topic = null; List.reset(); drawnKey = ""; }
    add(ok ? { t: bi("Chat মুছে দিয়েছি। বলুন, কী দেখব?", "Chat deleted. What shall I look at?"), hi: 1 } : { t: bi("Chat মোছা যায়নি। Internet দেখে আবার চেষ্টা করুন।", "The chat was not deleted. Check the internet and try again.") });
  }

  async function approve(m) {
    if (m.done || !msgs.includes(m)) return; const who = uid; m.done = "wait"; draw();
    try {
      if (new Date(m.draft.due) <= new Date()) throw new Error(bi("এই সময় পেরিয়ে গেছে, নতুন সময় দিয়ে আবার বলুন।", "That time has passed. Please ask again with a new time."));
      const row = await API.addReminder({ id: m.draft.id ||= crypto.randomUUID(), title: m.draft.title, note: "RAR-AI bot", due_at: m.draft.due, repeat: "none", for_role: "me", snooze_until: null, cheque_id: null, kind: "custom" });
      (S.reminders ||= []).push(row); S.reminders.sort((a, b) => remDue(a) - remDue(b)); saveCache(); updateBell(); refreshBadges(); m.done = "ok"; Keep.mark(m); feel("excited"); draw();
      if (CUR === "rem" && !DIRTY) route();
    } catch (e) {
      if (e?.code === "23505") { m.done = "ok"; Keep.mark(m); if (uid === who) draw(); return; }   /* the first try did reach the server */
      m.done = null; if (uid === who) feel("sad"); if (uid === who) add({ t: bi("সেভ হয়নি: ", "Not saved: ") + remErrMsg(e) }); }
  }

  /* ---------- 3. voice ---------- */
  const V = {
    on: false, run: 0, rec: null, lang: store.get("localStorage", "nabiad_bot_lang") === "en" ? "en" : "bn", heard: 0,
    can: () => !!(window.SpeechRecognition || window.webkitSpeechRecognition),
    shut: () => document.featurePolicy?.allowsFeature?.("microphone") === false,   /* the site's own Permissions-Policy header turns the mic off: no browser setting helps */
    show(st, cap) { el("st").textContent = st; el("cap").textContent = cap; el("cap").lang = isBn(cap) ? "bn" : "en"; place(); },
    start() {
      this.stop(); mode = "voice"; unread = 0;
      if (!this.can()) { this.show(bi("Voice নেই", "No voice"), bi("এই browser কথা শুনতে পারে না। Chrome বা Edge-এ চেষ্টা করুন, অথবা chat-এ লিখুন।", "This browser cannot listen. Try Chrome or Edge, or type in the chat.")); return draw(); }
      if (this.shut()) { this.show(bi("Mic বন্ধ", "Mic is off"), bi("এই site-এ mic বন্ধ আছে। Chat-এ লিখুন।", "The mic is off on this site. Type in the chat.")); return draw(); }
      this.on = true; this.heard = Date.now(); draw(); this.listen(++this.run);
    },
    stop() { Hold.drop(); this.on = false; this.run++; const r = this.rec; this.rec = null; try { r?.abort(); } catch { } try { window.speechSynthesis?.cancel(); window.RARBOT_TTS?.stop(); } catch { } bot.classList.remove("say"); look(); },
    pause(cap) { this.stop(); this.show(bi("Mic বন্ধ আছে", "Mic is off"), cap); draw(); },
    listen(id) {
      if (id !== this.run) return;
      const r = this.rec = new (window.SpeechRecognition || window.webkitSpeechRecognition)(); let fin = "", part = "", err = "";
      r.lang = this.lang === "bn" ? "bn-BD" : "en-US"; r.interimResults = true; r.continuous = false; r.maxAlternatives = 1;
      this.show(bi("শুনছি…", "Listening…"), bi("বলুন। কথা browser-এর voice service-এ যায়।", "Speak now. Your browser's voice service hears it."));
      r.onresult = e => { if (id !== this.run) return; let t = ""; for (const x of e.results) { t += x[0].transcript; if (x.isFinal) fin = t; } part = t; this.show(bi("আপনি বলছেন…", "You are saying…"), t); };
      r.onerror = e => { err = e.error; };
      r.onend = async () => {
        if (id !== this.run) return;
        fin = (fin || (err ? "" : part)).trim();   /* some phones end without a final result: keep the words already shown */
        if (fin) { this.heard = Date.now(); this.show(bi("ভাবছি…", "Thinking…"), fin); const a = await send(fin, true); if (id !== this.run || !a) return; await this.speak(a.t, id); if (id !== this.run) return; this.heard = Date.now(); return this.listen(id); }
        if (["not-allowed", "service-not-allowed"].includes(err)) return this.pause(bi("Mic-এর অনুমতি পাওয়া যায়নি। Browser-এর address bar থেকে mic চালু করুন, অথবা chat-এ লিখুন।", "The mic is not allowed. Allow it from the browser's address bar, or type in the chat."));
        if (err === "audio-capture") return this.pause(bi("কোনো mic পাওয়া যায়নি।", "No mic was found."));
        if (err === "network" || err === "language-not-supported") return this.pause(bi("Browser-এর voice service কাজ করছে না। একটু পরে চেষ্টা করুন, অথবা chat-এ লিখুন।", "The browser's voice service is not working. Try again later, or type in the chat."));
        if (Date.now() - this.heard > 40000) return this.pause(bi("অনেকক্ষণ কোনো কথা শুনিনি, তাই mic বন্ধ করেছি।", "I heard nothing for a while, so I turned the mic off."));
        setTimeout(() => this.listen(id), 300);
      };
      try { r.start(); } catch (e) { this.pause(String(e.message || e)); }
    },
    speak(text, id) {
      this.show(bi("RAR-AI বলছে…", "RAR-AI is speaking…"), text); bot.classList.add("say"); look();
      const words = text.replace(/৳\s?/g, "").replace(/•/g, "").replace(/([\d,]+\d)/g, n => n.replace(/,/g, "")).replace(/\n/g, ". ").slice(0, 400), bn = isBn(text);
      return new Promise(res => {
        let end = 0; const done = () => { clearTimeout(end); if (id === this.run) bot.classList.remove("say"); look(); res(); };
        const read = () => { end = setTimeout(done, clamp(text.length * 45, 1800, 7000)); };   /* no voice for this language: leave time to read it */
        if (window.RARBOT_TTS) return void window.RARBOT_TTS.speak(words, bn ? "bn" : "en").then(done, read);
        const sy = window.speechSynthesis, vs = sy ? sy.getVoices() : [], vo = vs.find(v => v.lang.toLowerCase().startsWith(bn ? "bn" : "en"));
        if (!vo) return read();
        const u = new SpeechSynthesisUtterance(words); u.voice = vo; u.lang = vo.lang; u.onend = done; u.onerror = done; end = setTimeout(() => { sy.cancel(); done(); }, 4000 + words.length * 130); sy.speak(u);
      });
    }
  };
  try { window.speechSynthesis?.getVoices(); } catch { }

  /* ---------- 3b. hold the send button to talk ---------- */
  /* Held down: speech is written into the box. Let go: the mic stops and the text stays, to be read or corrected. A tap sends it.
     Speech is never sent by itself. Phones end a sentence at a pause, so listening starts again for as long as the button is held. */
  const Hold = {
    down: false, live: false, rec: null, timer: 0, id: 0, note: 0,
    hint(t, ms) { clearTimeout(this.note); el("hint").textContent = t || ""; el("hint").hidden = !t; if (t && ms) this.note = setTimeout(() => this.hint(""), ms); },
    face() { const full = !!el("q").value.trim(), k = this.live || !full ? "mic" : "up", b = el("send"); if (b.dataset.k !== k) { b.dataset.k = k; b.innerHTML = svg(IC[k]); } const l = full ? bi("পাঠান", "Send") : bi("চাপলে voice-এ কথা, চেপে ধরলে লেখা", "Tap to talk, hold to dictate"); b.title = l; b.setAttribute("aria-label", l); el("f").classList.toggle("rec", this.live); look(); },
    press() { this.down = true; this.timer = setTimeout(() => { this.timer = 0; this.start(); }, 350); },
    start() {
      this.drop(true);
      if (!V.can()) return this.hint(bi("এই browser কথা শুনতে পারে না। Chrome-এ চেষ্টা করুন।", "This browser cannot listen. Try Chrome."), 6000);
      if (V.shut()) return this.hint(bi("এই site-এ mic বন্ধ আছে। এখানে লিখুন।", "The mic is off on this site. Type here."), 6000);
      this.live = true; this.face(); this.hint(bi("শুনছি (browser-এর service)… ছাড়লে থামবে।", "Listening (browser's service)… let go to stop.")); this.listen(this.id);
    },
    listen(id) {
      const r = this.rec = new (window.SpeechRecognition || window.webkitSpeechRecognition)(), before = el("q").value.trim(); let err = "";
      r.lang = V.lang === "bn" ? "bn-BD" : "en-US"; r.interimResults = true; r.continuous = false; r.maxAlternatives = 1;
      r.onstart = () => { if (id === this.id && !this.down) try { r.stop(); } catch { } };   /* let go before the mic was ready */
      r.onresult = e => { if (id !== this.id) return; let t = ""; for (const x of e.results) t += x[0].transcript; const q = el("q"); q.value = (before + " " + t.trim()).trim().slice(0, 1000); q.scrollLeft = q.scrollWidth; this.face(); };
      r.onerror = e => { err = e.error; };
      r.onend = () => {
        if (id !== this.id) return; this.rec = null;
        if (this.down && (!err || err === "no-speech")) return void setTimeout(() => { if (id === this.id) this.down ? this.listen(id) : this.end(""); }, 150);
        this.end(err);
      };
      try { r.start(); } catch (e) { this.end("start"); }
    },
    end(err) {
      this.live = false; this.rec = null; this.id++; this.face(); const full = !!el("q").value.trim();
      this.hint(["not-allowed", "service-not-allowed"].includes(err) ? bi("Mic-এর অনুমতি নেই। Browser-এর settings থেকে এই site-এর mic চালু করে আবার চেপে ধরুন।", "The mic is not allowed. Allow it for this site in the browser, then hold again.")
        : err === "audio-capture" ? bi("কোনো mic পাওয়া যায়নি।", "No mic was found.") : err && !["no-speech", "aborted"].includes(err) ? bi("Voice service কাজ করছে না। একটু পরে চেষ্টা করুন।", "The voice service is not working. Try again later.")
        : full ? bi("লেখাটা দেখে নিন, তারপর চাপলে যাবে।", "Check the text, then tap to send.") : bi("শুনিনি। চেপে ধরে বলুন।", "Heard nothing. Hold and speak."), 6000);
    },
    /* true when this release ended a recording (or a hold), so it is not a tap */
    release() {
      if (!this.down) return false; this.down = false; if (this.timer) { clearTimeout(this.timer); this.timer = 0; return false; }
      if (this.live) { if (this.rec) try { this.rec.stop(); } catch { } const id = this.id; setTimeout(() => { if (id === this.id && this.live) { const r = this.rec; this.end(""); try { r?.abort(); } catch { } } }, 2500); }
      return true;
    },
    drop(keep) { clearTimeout(this.timer); this.timer = 0; if (!keep) this.down = false; this.id++; const r = this.rec; this.rec = null; const was = this.live; this.live = false; try { r?.abort(); } catch { } if (was) { this.face(); this.hint(""); } }
  };

  /* ---------- 4. moving, opening, closing ---------- */
  /* one welcome a day, on whichever device the chat is opened first: hi marks it in the chat itself */
  async function greet() { if (greeted) return; greeted = true; const who = uid; store.set("sessionStorage", "nabiad_bot_hi", uid); if (msgs.some(m => m.hi && iso(new Date(m.at)) === today())) { feel("wink"); return; } busy++; draw(); const back = msgs.length > 0, t = await inTurn(() => welcome(back)); busy--; if (uid === who) { feel("wink"); add({ t, hi: 1 }); } }
  function go(m, focus) { V.stop(); mode = m; tipOn = false; if (m === "chat") greet(); if (m === "chat") { unread = 0; List.reset(); drawnKey = ""; } draw(); if (focus && m === "chat" && matchMedia("(pointer:fine)").matches) el("q").focus(); if (focus && m === "idle") bot.focus({ preventScroll: true }); }
  let d = null, tapAt = 0;
  bot.addEventListener("pointerdown", e => { if (e.button) return; const a = area(); d = { x: e.clientX, y: e.clientY, l: bot.offsetLeft, t: bot.offsetTop - a.t, a, go: false }; bot.setPointerCapture(e.pointerId); });
  bot.addEventListener("mousedown", e => e.preventDefault()); root.addEventListener("dragstart", e => e.preventDefault());   /* else the browser may start its own drag and cancel ours */
  bot.addEventListener("pointermove", e => {
    if (!d) return; const dx = e.clientX - d.x, dy = e.clientY - d.y; if (!d.go && Math.hypot(dx, dy) < 7) return;
    d.go = true; moved = true; tipOn = false; tip.hidden = true; bot.classList.add("drag"); look(); pos = { x: clamp((d.l + dx - 8) / (d.a.w - W - 16), 0, 1), y: clamp((d.t + dy - 8) / (d.a.h - H - 16), 0, 1) }; place();
  });
  const toggle = () => { moved = true; go(mode === "chat" ? "idle" : "chat", true); };
  const drop = tap => { if (!d) return; const dragged = d.go; d = null; bot.classList.remove("drag"); look(); if (dragged) store.set("localStorage", "nabiad_bot_pos", pos); if (tap) { tapAt = Date.now(); taps = [...taps, tapAt].filter(x => tapAt - x < 2500); if (taps.length > 4) feel("angry", 4000); if (!dragged) toggle(); } };
  /* a press opens the chat on pointerup: browsers send no click for a tap right after a drag. The click handler is for the keyboard and screen readers. */
  bot.addEventListener("pointerup", () => drop(true)); bot.addEventListener("pointercancel", () => drop(false));
  bot.addEventListener("click", () => { if (Date.now() - tapAt > 700) toggle(); });
  bot.addEventListener("keydown", e => { const s = { ArrowLeft: [-.05, 0], ArrowRight: [.05, 0], ArrowUp: [0, -.05], ArrowDown: [0, .05] }[e.key]; if (!s) return; e.preventDefault(); moved = true; tipOn = false; tip.hidden = true; pos = { x: clamp(pos.x + s[0], 0, 1), y: clamp(pos.y + s[1], 0, 1) }; place(); store.set("localStorage", "nabiad_bot_pos", pos); });
  chat.addEventListener("keydown", e => { if (e.key === "Escape") go("idle", true); });
  el("again").onclick = () => V.start(); el("x").onclick = () => go("idle", true); el("off").onclick = () => go("idle", true); el("open").onclick = () => go("chat", true);
  el("vl").onclick = () => { V.lang = V.lang === "bn" ? "en" : "bn"; store.set("localStorage", "nabiad_bot_lang", V.lang); V.on ? V.start() : draw(); };
  el("f").addEventListener("submit", e => { e.preventDefault(); const v = el("q").value.trim(); Hold.drop(); if (v) { el("q").value = ""; Hold.hint(""); Hold.face(); send(v); } else Hold.hint(bi("চেপে ধরে রেখে কথা বলুন, অথবা এখানে লিখুন।", "Hold the button and speak, or type here."), 5000); });
  { const b = el("send"); let held = 0;
    b.addEventListener("mousedown", e => e.preventDefault());        /* keep the keyboard open: closing it would move the button from under the finger */
    b.addEventListener("contextmenu", e => e.preventDefault());
    b.addEventListener("pointerdown", e => { if (e.button) return; held = 0; try { b.setPointerCapture(e.pointerId); } catch { } Hold.press(); });
    for (const t of ["pointerup", "pointercancel", "lostpointercapture"]) b.addEventListener(t, () => { if (Hold.release()) held = Date.now(); });
    b.addEventListener("click", e => { if (Date.now() - held < 700) { e.preventDefault(); held = 0; } else if (!el("q").value.trim() && (e.detail || root.activeElement === b)) { e.preventDefault(); V.start(); } }); }   /* a tap on the empty box's mic: talk with the bot (voice mode) */
  el("q").addEventListener("input", () => { if (Hold.live) Hold.drop(); Hold.face(); });
  addEventListener("resize", place); window.visualViewport?.addEventListener("resize", place); window.visualViewport?.addEventListener("scroll", place);
  document.addEventListener("visibilitychange", () => { if (document.hidden && V.on) V.pause(bi("App থেকে বের হওয়ায় mic বন্ধ করেছি।", "You left the app, so I turned the mic off.")); });
  addEventListener("hashchange", () => setTimeout(draw, 0)); addEventListener("nabiad:motion-change", draw);

  /* only for a signed-in office user (not the login page, a sales login, or an Admin "view as user" preview: that chat is the user's own); the lock screen (z-index 300) covers it and turns the mic off */
  function sync() {
    const show = !!(S.me && document.getElementById("view") && !isSales() && !S.viewAs), lock = !!document.getElementById("lockroot"), id = show ? S.me.id : null;
    if (lock && V.on) V.pause(bi("App লক হওয়ায় mic বন্ধ করেছি।", "The app locked, so I turned the mic off."));
    if (id !== uid) { V.stop(); uid = id; mode = "idle"; unread = 0; topic = null; drawnKey = ""; List.reset(); feel(null); tintBot(id && colour()); msgs = []; Keep.on = null; if (!id) store.set("sessionStorage", "nabiad_bot_hi", null); else openChat(id);
      greeted = store.get("sessionStorage", "nabiad_bot_hi") === id; tipOn = !!id && !greeted; clearTimeout(tipT); if (tipOn) tipT = setTimeout(() => { tipOn = false; draw(); }, 12000); }
    host.hidden = !show || lock || Keep.on !== id; if (!host.hidden) draw();
    const b = document.getElementById("st-bot"); if (b) settings(b);
  }
  /* the bot appears once this user's own chat is here; without the table (or without internet) it stays away */
  let off = false;
  async function openChat(id) {
    if (off) return;
    try {
      const l = await Keep.load(id); if (uid !== id) return;
      msgs = l; msgs.forEach(m => { if (m.done === "wait") m.done = null; }); Keep.on = id; sync();
    } catch (e) {
      if (/42P01|42501|PGRST205/.test(e?.code || "")) off = true;   /* not applied, or switched off by the owner */
      console.warn("rarbot chat", e?.message || e);
    }
  }
  addEventListener("online", () => { if (!uid) return; if (Keep.on === uid) Keep.flush(); else openChat(uid); });
  document.body.append(host);
  new MutationObserver(sync).observe(document.getElementById("app"), { childList: true });
  new MutationObserver(ms => { if (ms.some(m => [...m.addedNodes, ...m.removedNodes].some(n => n.id === "lockroot"))) sync(); }).observe(document.body, { childList: true });
  window.RarBot = { answer, tongue: q => tongue(clean(q)), parseReminder, settings, FACES };   /* settings: vSettings in app.js; the rest: tests/ui/rarbot-test.js */
  sync(); awake();
})();
