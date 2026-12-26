/* RAR-AI bot. Two uses of one file:
   - staff (wp-admin and the shop pages): the notes below;
   - shoppers (RAR_AI_BOT.shop): the same robot helps to find a product and put it in the cart. That chat stays in the browser tab, is not
     stored on the server. An item goes into the cart after a press on its button, or when the shopper asks for that one product by name.
     A delivery address the shopper types is shown back as a short form; it goes into their own WooCommerce cart (for the checkout) only
     after a press on Save. The bot never places an order: that is done at checkout, by the shopper.
   The chat screen follows Finance Suite's RAR-AI bot (v6.272, with v6.271's faces and colour choice).
   A draggable robot: click = small chat beside it, minimise the chat = voice mode, and every spoken line is written into the chat.
   Answers and the chat itself come from this site's own REST routes (rar-ai-bot/v1); the server returns only the signed-in user's chat.
   The bot only drafts: a description is saved after a press on Approve, never by voice or by typing "approve".
   Voice typing uses the browser's own SpeechRecognition, which may send the audio to the browser maker's service. */
"use strict";
(() => {
  const C = window.RAR_AI_BOT;
  if (!C || !C.uid || window.top !== window || document.getElementById("rarbot")) return;
  const SHOP = !!C.shop, LOG = "rar_ai_shop_log";
  const isBn = s => /[\u0980-\u09F1\u09F4-\u09FF]/.test(s);
  const clamp = (v, a, b) => Math.max(a, Math.min(b, v));
  const store = {
    get(area, k) { try { return JSON.parse(window[area].getItem(k)); } catch { return null; } },
    set(area, k, v) { try { window[area].setItem(k, JSON.stringify(v)); } catch { } }
  };

  /* ---------- 1. server ---------- */
  const GONE = "আপনার login শেষ হয়ে গেছে বা বদলে গেছে। পেজ reload করুন।";
  async function api(path, method = "GET", body) {
    let r, j;
    try {
      r = await fetch(C.rest + path, { method, credentials: "same-origin", cache: "no-store", headers: { ...(C.nonce && { "X-WP-Nonce": C.nonce }), ...(body && { "Content-Type": "application/json" }) }, body: body && JSON.stringify(body) });
      j = await r.json();
    } catch { throw new Error("Site-এর সাথে যোগাযোগ হয়নি। একটু পরে আবার চেষ্টা করুন।"); }
    if (r.ok) return j;
    const e = new Error(/^rar_ai_/.test(j.code) ? j.message : "এখন উত্তর দেওয়া যাচ্ছে না। একটু পরে আবার চেষ্টা করুন।");
    if (SHOP) throw e;
    if (r.status === 401 || ["rest_cookie_invalid_nonce", "rest_forbidden"].includes(j.code)) { e.message = GONE; signedOut(); }
    throw e;
  }

  /* ---------- 2. view ---------- */
  /* the robot, its faces and colours and the chat screen come from RAR-AI's shared look (integrations/bot/look.js in ruhulaminrevens/RAR-AI) */
  /* @look */
  const { W, H, IC, svg, robot, wear, FACES, dye, BOTCSS, PICKCSS } = LOOK;
  const host = document.createElement("div"); host.id = "rarbot";
  const root = host.attachShadow({ mode: "open" });
  /* this site's own colours, above the theme's layers; the colour picker sits under the header; product cards and the address form */
  root.innerHTML = `<style>${BOTCSS}${PICKCSS}
${LOOK.CSS}
:host{--txt:#172033;--mut:#5b6478;--surface:#fff;--surface2:#f4f6fb;--line:#d9deea;--pri:#4f46e5;--pri-soft:#e9e8fd;--pri-ink:#3730a3;--rd:#b4123a;--sh2:0 12px 32px rgba(17,23,51,.22);--font:system-ui,-apple-system,"Segoe UI",Roboto,"Noto Sans Bengali","Nirmala UI",Vrinda,sans-serif;--rbz:99980}
#look{border-bottom:1px solid var(--line);padding:8px 12px;display:flex;gap:10px;align-items:center;font-size:13px;color:var(--mut)}#look b{display:block;color:var(--txt);font-weight:600}
#p{width:64px;padding:4px 2px 2px;font-size:11px;line-height:1.2}#p svg{width:44px;height:48px;margin-bottom:2px}#c{gap:2px;margin-top:4px}#c button,#c label{width:30px;height:30px}#c i{width:22px;height:22px}
.m.wide{max-width:100%;align-self:stretch}.pc .bt,.af .bt{min-height:34px;border-radius:10px;font-size:13px}@media(pointer:coarse){.pc .bt,.af .bt{min-height:42px}}
.pc{display:grid;grid-template-columns:64px 1fr;gap:4px 10px;align-items:center;border:1px solid var(--line);border-radius:14px;padding:8px;margin-top:6px;white-space:normal;background:var(--surface);width:100%}.pc img,.pc i{width:64px;height:64px;border-radius:8px;object-fit:cover;background:var(--surface2);display:block}
.af{display:grid;gap:6px;margin-top:6px;white-space:normal;width:100%;border:1px solid var(--line);border-radius:14px;padding:10px}.af label{font-size:13px;color:var(--mut)}.af input,.af select{width:100%;box-sizing:border-box;min-height:40px;border:1px solid var(--line);border-radius:8px;padding:0 10px;font-size:15px;background:var(--surface2);color:inherit}
.pc a{color:inherit;font-weight:600;font-size:13px;line-height:1.35}.pc s{color:var(--mut);font-size:13px;margin-left:6px}.pc span{display:block;font-size:12px;color:var(--mut)}.pc b{font-weight:600}.pc .bt{grid-column:1/-1}
</style>${LOOK.html({ max: SHOP ? 300 : 2000, panelIcon: "M12 3a9 9 0 1 0 0 18c1.1 0 1.6-.8 1.6-1.6 0-.5-.2-.9-.5-1.2-.3-.3-.5-.7-.5-1.2 0-.9.7-1.6 1.6-1.6H16a5 5 0 0 0 5-5c0-4-4-7.4-9-7.4zM7.5 12.5h0M9.5 8h0M14.5 8h0M17 12h0", panel: `<button id="p" type="button">${robot("p")}<span></span></button><div><b>Bot-এর রং</b>শুধু এই device-এ। বাঁয়ের bot-এ চাপলে তার মুখগুলো দেখবেন।<div id="c" role="group" aria-label="Bot-এর রং"></div></div>` })}`;
  const el = id => root.getElementById(id), bot = el("bot"), chat = el("chat"), voice = el("voice"), tip = el("tip"), log = el("log");
  /* the page's own keyboard shortcuts and smooth wheel must not react to typing or scrolling in here */
  ["keydown", "keyup", "keypress", "wheel"].forEach(t => root.addEventListener(t, e => e.stopPropagation()));

  let mode = "idle", pos = { x: 1, y: .62 }, unread = 0, moved = false, tipOn = false, msgs = [], busy = 0, ready = null, out = false;
  { const p = store.get("localStorage", "rar_ai_bot_pos"); if (p && p.x >= 0 && p.x <= 1 && p.y >= 0 && p.y <= 1) { pos = p; moved = true; } }

  function area() {
    const v = window.visualViewport, w = document.documentElement.clientWidth, bar = document.getElementById("wpadminbar"), t = bar ? Math.max(0, Math.round(bar.getBoundingClientRect().bottom)) : 0;
    return v && v.scale === 1 && innerHeight - v.height > 120 ? { w, h: v.height, t: v.offsetTop, kb: true } : { w, h: innerHeight - t, t, kb: false };
  }
  function place() { const a = area(); LOOK.beside(a, pos, a.kb && mode === "chat", bot, chat, [chat, voice, tip]); }

  function bubble(m) {
    const d = document.createElement("div"); d.className = "m" + (m.me ? " me" : ""); d.lang = isBn(m.t) ? "bn" : "en";
    d.append(LOOK.body(m.t, m.me));
    const meta = [m.v && "Voice থেকে", m.src].filter(Boolean).join(" · "); if (meta) { const s = document.createElement("small"); s.textContent = meta; d.append(s); }
    const ac = document.createElement("div"); ac.className = "ac";
    const btn = (label, fn, cls = "") => { const b = document.createElement("button"); b.type = "button"; b.className = "bt " + cls; b.textContent = label; if (fn) b.onclick = fn; else b.disabled = true; ac.append(b); };
    if (m.wait) btn("একটু অপেক্ষা…");
    else if (m.state === "new") { btn("Approve", () => act(m, "/approve"), "pri"); btn("বাতিল", () => act(m, "/discard")); }
    else if (m.state === "ok") { btn("✓ সেভ হয়েছে"); btn("আগেরটা ফেরত আনুন", () => act(m, "/undo")); }
    else if (m.state === "no") btn("বাতিল করা হয়েছে");
    else if (m.state === "undone") btn("আগেরটা ফেরত এসেছে");
    if (m.reload) btn("পেজ reload করুন", () => location.reload());
    if (m.wipe && m === msgs.at(-1)) { btn(say("মুছে দিন", "Delete"), () => wipe(m), "pri"); btn(say("না", "No"), () => { delete m.wipe; keep(); draw(); }); }
    for (const p of m.cards || []) d.append(card(p, m));
    if (m.addr) d.append(addrForm(m));
    if (m.cards?.length || m.addr) d.classList.add("wide");
    if (m.links) for (const l of m.links) btn(l.label, () => leave(l.url));
    if (m.link) btn(m.link.label, () => leave(m.link.url));
    if (ac.childNodes.length) d.append(ac);
    return d;
  }
  function card(p, m) {
    const c = document.createElement("div"), a = document.createElement("a"), x = document.createElement("div"), pr = document.createElement("div"), st = document.createElement("span"); c.className = "pc";
    let im = document.createElement("i"); if (/^https?:/.test(p.img)) { im = new Image(64, 64); im.src = p.img; im.alt = ""; im.loading = "lazy"; }
    a.textContent = p.name; a.href = /^https?:/.test(p.url) ? p.url : "#"; const b = document.createElement("b"); b.textContent = p.price; pr.append(b); if (p.was) { const s = document.createElement("s"); s.textContent = p.was; pr.append(s); }
    st.textContent = p.stock; x.append(a, pr, st); c.append(im, x);
    if (p.add || p.pick) { const t = document.createElement("button"); t.type = "button"; t.className = "bt" + (p.add ? " pri" : ""); t.textContent = p.pick ? "ধরন বেছে নিন" : p.done === "wait" ? "একটু অপেক্ষা…" : p.done ? "✓ Cart-এ আছে, আরও একটা দিন" : "Cart-এ দিন"; t.disabled = p.done === "wait"; t.onclick = () => p.pick ? leave(p.url) : addToCart(p); c.append(t); }
    return c;
  }
  /* the address the shopper typed, to check and save for the checkout; saved values are only what this form shows */
  function addrForm(m) {
    const f = document.createElement("div"), a = m.addr; f.className = "af";
    if (a.done) { const b = document.createElement("button"); b.type = "button"; b.className = "bt"; b.disabled = true; b.textContent = "✓ Checkout-এ বসানো হয়েছে"; f.append(b); return f; }
    const row = (k, label, type = "text") => {
      const l = document.createElement("label"), i = document.createElement(type === "select" ? "select" : "input"), id = "rarbot-a-" + k + "-" + (m.at || "").replace(/\W/g, "");
      l.textContent = label; l.htmlFor = id; i.id = id;
      if (type === "select") { i.append(new Option("জেলা বেছে নিন", "")); for (const [c, n] of m.states || []) i.append(new Option(n, c)); }
      else { i.type = type; if (k === "phone") { i.inputMode = "tel"; i.autocomplete = "tel"; } i.maxLength = k === "line" ? 120 : 40; }
      i.value = a[k] || ""; i.oninput = i.onchange = () => { a[k] = i.value; keep(); }; f.append(l, i);
    };
    row("name", "নাম"); row("phone", "Mobile নম্বর", "tel"); row("state", "জেলা", "select"); row("city", "এলাকা / থানা"); row("line", "বাসা, রোড, এলাকা");
    const b = document.createElement("button"); b.type = "button"; b.className = "bt pri"; b.textContent = a.wait ? "একটু অপেক্ষা…" : "Save"; b.disabled = !!a.wait; b.onclick = () => saveAddr(m); f.append(b);
    return f;
  }
  async function saveAddr(m) {
    const a = m.addr, phone = String(a.phone || "").replace(/[\s-]/g, "").replace(/^\+?88/, "");
    const miss = [!String(a.name || "").trim() && "নাম", !/^01[3-9]\d{8}$/.test(phone) && "ঠিক mobile নম্বর (01 দিয়ে ১১ সংখ্যা)", !a.state && "জেলা", !String(a.line || "").trim() && "বাসা/রোড"].filter(Boolean);
    if (miss.length) { note("এগুলো লিখে আবার Save চাপুন: " + miss.join(", ")); return; }
    a.wait = true; draw();
    const addr = { first_name: a.name.trim(), last_name: "", company: "", address_1: a.line.trim(), address_2: "", city: String(a.city || "").trim(), state: a.state, postcode: "", country: "BD", phone };
    try {
      const g = await fetch(C.cart, { credentials: "same-origin", cache: "no-store" }), r = await fetch(C.cart + "/update-customer", { method: "POST", credentials: "same-origin", headers: { "Content-Type": "application/json", Nonce: g.headers.get("Nonce") || "" }, body: JSON.stringify({ billing_address: addr, shipping_address: addr }) }), j = await r.json();
      if (!r.ok) throw new Error(plain(j.message) || "");
      a.done = true; a.phone = phone; m.states = [];
      msgs.push({ t: "ঠিকানা save হয়েছে, checkout-এ আগে থেকে লেখা থাকবে। সেখানে দেখে নিয়ে order confirm করুন।", at: new Date().toISOString(), links: [{ label: "Checkout-এ যান", url: C.checkout }, { label: "Cart দেখুন", url: C.cartUrl }] });
    } catch (e) { note("ঠিকানা save হয়নি। " + (e instanceof TypeError ? "একটু পরে আবার চেষ্টা করুন।" : e.message)); } finally { a.wait = false; keep(); draw(); }
  }
  /* WooCommerce's own cart address; it hands out the key (Nonce) that the add request needs */
  async function addToCart(p) {
    if (p.done === "wait") return; const was = p.done; p.done = "wait"; draw();
    try {
      const g = await fetch(C.cart, { credentials: "same-origin", cache: "no-store" }), r = await fetch(C.cart + "/add-item", { method: "POST", credentials: "same-origin", headers: { "Content-Type": "application/json", Nonce: g.headers.get("Nonce") || "" }, body: JSON.stringify({ id: p.id, quantity: 1 }) }), j = await r.json();
      if (!r.ok) throw new Error(plain(j.message) || "");
      p.done = true; feel("excited"); msgs.push({ t: `Cart-এ দেওয়া হয়েছে: ${p.name}। Cart-এ এখন ${j.items_count}টা।`, at: new Date().toISOString(), links: [{ label: "Cart দেখুন", url: C.cartUrl }, { label: "Checkout-এ যান", url: C.checkout }] });
      window.jQuery?.(document.body).trigger("wc_fragment_refresh");   /* the theme's own cart icon */
    } catch (e) { p.done = was; note("Cart-এ দেওয়া যায়নি। " + (e instanceof TypeError ? "একটু পরে আবার চেষ্টা করুন।" : e.message)); } finally { keep(); draw(); }
  }
  const plain = h => new DOMParser().parseFromString(String(h || ""), "text/html").body.textContent.trim();
  /* a shopper's chat lives in this browser tab only and is gone when the tab closes */
  const keep = () => { if (SHOP) store.set("sessionStorage", LOG, msgs.slice(-40).map(m => m.cards ? { ...m, cards: m.cards.map(p => ({ ...p, done: p.done === true })) } : m)); };
  /* this site only: a link always comes from our own server, this is a second check */
  function leave(url) { const u = new URL(url, location.href); if (u.origin === location.origin) location.assign(u.href); }

  const CHIPS = SHOP ? [...(C.where.product ? ["এটা কেমন?", "এর মতো আর কী আছে?"] : []), "কোনটায় offer আছে?", "500 টাকার মধ্যে দেখান", "সবচেয়ে জনপ্রিয় কোনটা?", "Delivery charge কত?"] : C.limited ? ["কোনটার stock শেষ?", "কোনটার stock কম?", "কী কী পারো?"] : ["আজকের বিক্রি কত?", "এই পেজে কী আছে?", "কোনটার stock শেষ?", "কোন product-এর description নেই?"];
  CHIPS.forEach(q => { const b = document.createElement("button"); b.type = "button"; b.textContent = q; b.onclick = () => send(q); el("chips").append(b); });
  /* on a PC the suggestions move with the mouse: drag them, turn the wheel, or press the arrows at the ends */
  const ends = LOOK.chips(el("chips"), el("cw"), el("nl"), el("nr"));
  const hour = new Date().getHours(), hi = hour >= 5 && hour < 12 ? "শুভ সকাল" : hour >= 12 && hour < 17 ? "শুভ দুপুর" : hour >= 17 && hour < 20 ? "শুভ সন্ধ্যা" : "হ্যালো";
  tip.textContent = SHOP ? `${hi}! কী খুঁজছেন? আমাকে চাপুন, খুঁজে দিচ্ছি।` : `${hi}, ${C.name}! ` + (moved ? "কিছু লাগলে আমাকে চাপুন।" : "আমাকে টেনে যেকোনো জায়গায় নিন। চাপলে chat খুলবে।");
  el("who").textContent = SHOP ? `${C.name} sales assistant` : `${C.name}-এর assistant`;
  el("ctx").textContent = SHOP ? "স্বয়ংক্রিয় assistant · test version" : "দেখছে: " + (C.where.title || document.title) + " · test version";
  bot.setAttribute("aria-label", "RAR-AI bot। চাপলে chat খোলে, arrow key দিয়ে সরানো যায়।");
  chat.setAttribute("aria-label", "RAR-AI chat"); voice.setAttribute("aria-label", "RAR-AI voice"); el("q").setAttribute("aria-label", "বার্তা"); el("q").placeholder = "এখানে লিখুন…";
  for (const [id, l] of [["x", "বন্ধ"]]) { el(id).title = l; el(id).setAttribute("aria-label", l); }
  el("open").textContent = "Chat দেখুন"; el("off").textContent = "Voice বন্ধ"; el("again").textContent = "আবার বলুন";

  /* the chat list as in every RAR-AI bot (LOOK); a message keeps its place in the list across redraws by its id or time */
  const List = LOOK.chatLog({ log, down: el("down"), bubble,
    key: (m, i) => m.id ? "i" + m.id : (m.at || "") + "|" + i + "|" + String(m.t).slice(0, 40),
    day: t => { const y = new Date(); y.setDate(y.getDate() - 1); return t.toDateString() === new Date().toDateString() ? "আজ" : t.toDateString() === y.toDateString() ? "গতকাল" : t.toLocaleDateString("en-GB", { day: "numeric", month: "short" }); },
    typing: () => "উত্তর লিখছে" });
  let drawn = "", opened = false;
  function draw() {
    chat.hidden = mode !== "chat"; voice.hidden = mode !== "voice"; tip.hidden = !tipOn || mode !== "idle";
    bot.classList.toggle("live", mode === "voice" && V.on); voice.classList.toggle("on", V.on); el("n").hidden = !unread; el("n").textContent = unread;
    bot.setAttribute("aria-expanded", mode === "chat");
    el("again").hidden = V.on || !V.can(); el("vl").textContent = V.lang === "bn" ? "বাংলা → EN" : "EN → বাংলা"; el("vl").hidden = !V.can();
    el("vl").setAttribute("aria-label", V.lang === "bn" ? "শুনছে বাংলায়, English-এ বদলান" : "Listening in English, switch to Bangla");
    Hold.face(); look();
    const key = JSON.stringify(msgs) + busy;
    if (mode !== "chat") opened = false;
    else if (key !== drawn || !opened) { if (!opened) List.reset(); opened = true; drawn = key; place(); List.draw(msgs, busy); }
    place(); if (mode === "chat") ends();
  }
  el("down").title = "শেষ message-এ যান"; el("down").setAttribute("aria-label", "শেষ message-এ যান");

  /* ---------- 2b. the bot's face and colour ---------- */
  /* the face follows what the bot is doing; a feeling shows for a while after an answer; after 3 quiet minutes it naps */
  let fx = null, fxEnd = 0, last = Date.now(), taps = [];
  function mood() {
    if (bot.classList.contains("drag")) return "surprised";
    if (busy) return "think";
    if (fx && Date.now() < fxEnd) return fx;
    if (V.on || Hold.live) return "listen";
    if (mode === "idle" && Date.now() - last > 180000) return "sleepy";
    return "smile";
  }
  function look() { const k = mood(); wear(bot, k); wear(el("av"), k); }
  function feel(k, ms = 3500) { if (!FACES[k]) return; fx = k; fxEnd = Date.now() + ms; last = Date.now(); look(); setTimeout(look, ms + 50); }
  setInterval(() => { if (!document.hidden) look(); }, 20000);
  ["pointerdown", "keydown"].forEach(t => root.addEventListener(t, () => { last = Date.now(); }, true));
  el("av").onclick = () => feel(["wink", "happy", "love", "cool", "excited"][Math.floor(Math.random() * 5)]);
  el("av").title = "RAR-AI"; el("av").setAttribute("aria-label", "RAR-AI-এর মুখ");
  /* a face the person asks for in words ("হাসো", "রাগ দেখাও", "wink"); the rest of the message goes to the server as usual */
  const rx = p => new RegExp(p, "iu");
  function faceAsk(q) {
    q = q.toLowerCase().replace(/[!?।.,]+/g, " ").replace(/\s+/g, " ").trim(); if (q.split(" ").length > 6) return null;
    const k = Object.keys(FACES).reverse().find(f => rx(FACES[f][2]).test(q));
    return k && rx("(^| )(মুখ|ফেস|চেহারা|দেখাও|দেখান|করো|করে|দাও|হও|হাসো|face|show|make|be|look|expression|এক্সপ্রেশন)( |$)").test(q) ? k : null;
  }
  /* what the person's own words make the bot feel; the answer comes from the server as before */
  const answerFace = q => rx("^(হা ?হা|হে ?হে|ha ?ha|he ?he|lol|😂|🤣)").test(q) ? "laugh" : rx("বাজে|ফালতু|বোকা|গাধা|\\bstupid|\\buseless|\\bidiot|bad bot").test(q) ? "sad"
    : q.split(/\s+/).length <= 8 && rx("ভালোবাসি|ভালবাসি|ধন্যবাদ|থ্যাংক|সুন্দর|দারুণ|চমৎকার|সাবাস|শাবাশ|কিউট|^বাহ|thank|love you|good (job|bot)|well done|\\b(great|awesome|cute|nice)\\b").test(q) ? "love" : null;

  /* colour: chosen under the chat's header, kept in this browser only */
  const LOOKKEY = "rar_ai_bot_look_" + (SHOP ? "shop" : C.uid);
  let color = LOOK.hex(store.get("localStorage", LOOKKEY));
  LOOK.picker({ preview: el("p"), group: el("c"), t: bn => bn, get: () => color,
    set: v => { color = v; if (v) store.set("localStorage", LOOKKEY, v); else try { localStorage.removeItem(LOOKKEY); } catch { } dye(el("w"), v); },
    pressed: () => feel("happy", 2000) });
  dye(el("w"), color);
  el("pal").title = "Bot-এর রং"; el("pal").setAttribute("aria-label", "Bot-এর রং বদলান");
  el("pal").onclick = () => { const p = el("look"); p.hidden = !p.hidden; el("pal").setAttribute("aria-expanded", String(!p.hidden)); place(); };

  /* ---------- 3. talking to the server ---------- */
  /* another person signed in, or nobody is: forget this chat at once */
  function signedOut() { out = true; msgs = []; unread = 0; drawn = ""; opened = false; V.stop(); if (mode === "voice") mode = "chat"; draw(); }
  function take(j) { if (j.uid !== C.uid) { signedOut(); throw new Error(GONE); } msgs = j.log; }
  const note = t => { msgs.push({ t, at: new Date().toISOString() }); feel("sad"); draw(); };
  const welcome = () => { msgs.push({ t: `${hi}! আমি ${C.name}-এর স্বয়ংক্রিয় assistant। কী খুঁজছেন, বাজেট কত, বলুন। আমি product খুঁজে দেব, cart-এ দিতেও সাহায্য করব।`, at: new Date().toISOString() }); keep(); feel("wink"); };
  /* first opening on a page: loads this user's own chat; the server adds one greeting per sign-in */
  function load() {
    if (SHOP) {
      if (!ready) { const old = store.get("sessionStorage", LOG); msgs = Array.isArray(old) ? old : []; ready = Promise.resolve(); if (!msgs.length) welcome(); }
      return ready;
    }
    return ready ||= (async () => {
      busy++; draw();
      try { take(await api("/hello", "POST")); store.set("sessionStorage", "rar_ai_bot_hi", C.uid); feel("wink"); } catch (e) { ready = null; note(e.message); } finally { busy--; draw(); }
    })();
  }

  /* the language the answers are in: Bangla until English is asked for in words; the server decides. A staff user's choice is kept there, a shopper's in this tab */
  let tongue = (SHOP ? store.get("sessionStorage", LOG + "_lang") : C.lang) === "en" ? "en" : "bn";
  async function sendShop(text, byVoice) {
    /* "this one" means the last answer, but on another product's page it means that product */
    await load(); const last = [...msgs].reverse().find(m => m.cards?.length); msgs.push({ me: true, t: text, v: !!byVoice, at: new Date().toISOString() }); busy++; draw();
    try {
      const j = await api("/ask", "POST", { text: text.slice(0, 300), lang: tongue, product: C.where.product, seen: last && (!C.where.product || last.on === C.where.product) ? last.cards.map(p => p.id) : [], last: [...msgs].reverse().find(m => m.about)?.about || "", shown: [...new Set(msgs.flatMap(m => (m.cards || []).map(p => p.id)))].slice(-60), ...(C.shop && { turns: msgs.slice(0, -1).filter(m => m.t).slice(-6).map(m => ({ who: m.me ? "user" : "bot", text: (m.t + (m.cards?.length ? " [" + m.cards.map(p => p.name).join("; ") + "]" : "")).slice(0, 400) })) }) }), a = { t: j.t, cards: j.cards, links: j.links, ...(j.about && { about: j.about }), on: C.where.product, at: new Date().toISOString(), ...(j.addr && { addr: j.addr, states: j.states }) };
      tongue = j.lang; store.set("sessionStorage", LOG + "_lang", tongue); msgs.push(a); feel(answerFace(text) || (a.cards?.length ? "happy" : "smile"), 3000); if (j.auto && a.cards.length === 1) addToCart(a.cards[0]); if (mode !== "chat") unread++; return byVoice ? { t: [j.t, ...j.cards.map((p, i) => `${i + 1}. ${p.name}, ${p.price}`)].join("\n") } : a;
    } catch (e) { note(e.message); return null; } finally { busy--; keep(); draw(); }
  }
  /* a face asked for in words is shown here; it is not sent to the server */
  async function showFace(text, k, byVoice) {
    await load(); const t = tongue === "en" ? `Here you go: ${FACES[k][1]}.` : `এই যে দেখুন: ${FACES[k][0]}।`, at = new Date().toISOString();
    msgs.push({ me: true, t: text, v: !!byVoice, at }, { t, at }); feel(k, 6000); keep(); draw(); return { t };
  }
  /* clearing the chat: the header's button, or "chat clear করুন" in words, first asks; the press on "মুছে দিন" clears it.
     A shopper's chat is only in this tab; a staff user's is deleted on the server (only their own rows) */
  const say = (bn, en) => tongue === "en" ? en : bn;
  const WIPE = "(chat|চ্যাট|আলাপ|history|ইতিহাস).*(clear|ক্লিয়ার|ক্লিয়ার|মুছ|\\bmuch[eo]|delete|ডিলিট|reset)|(clear|ক্লিয়ার|ক্লিয়ার|delete|মুছ|\\bmuch[eo]|reset).*(chat|চ্যাট|আলাপ|history|ইতিহাস)";
  async function askWipe(text, byVoice) {
    await load(); if (!SHOP && out) { note(GONE); return null; }
    msgs = msgs.filter(m => !m.wipe); const at = new Date().toISOString(), t = say("এই chat-এর সব লেখা মুছে দেব? আর ফেরত আনা যাবে না।", "Delete everything in this chat? It cannot be brought back.");
    if (text) msgs.push({ me: true, t: text, v: !!byVoice, at }); msgs.push({ t, at, wipe: 1 }); keep(); draw(); return { t };
  }
  async function wipe(m) {
    if (busy) return; delete m.wipe;
    if (!SHOP) { busy++; draw(); try { await api("/log", "DELETE"); } catch (e) { busy--; note(e.message); return; } busy--; }
    msgs = []; List.reset(); drawn = ""; unread = 0;
    if (SHOP) welcome(); else msgs.push({ t: say("Chat মুছে দিয়েছি। বলুন, কী দেখব?", "Chat deleted. What shall I look at?"), at: new Date().toISOString() });
    keep(); feel("happy", 2000); draw();
  }
  el("clr").onclick = () => { if (!busy) askWipe(); };
  el("clr").title = "Chat মুছুন"; el("clr").setAttribute("aria-label", "এই chat মুছে নতুন করে শুরু করুন");
  async function send(text, byVoice) {
    const fk = faceAsk(text); if (fk) return showFace(text, fk, byVoice);
    { const w = text.toLowerCase().replace(/[!?।.,]+/g, " ").trim(); if (w.split(/\s+/).length <= 7 && rx(WIPE).test(w)) return askWipe(text, byVoice); }
    if (SHOP) return sendShop(text, byVoice);
    await load(); if (out) { note(GONE); return null; }
    const mine = { me: true, t: text, v: !!byVoice, at: new Date().toISOString() }; msgs.push(mine); busy++; draw();
    try {
      const j = await api("/ask", "POST", { text, voice: !!byVoice, ...C.where }), i = msgs.indexOf(mine);
      if (i < 0) return null;
      tongue = j.lang; msgs.splice(i, 1, ...j.log); feel(answerFace(text) || "happy", 3000); if (mode !== "chat") unread += j.log.length;
      if (j.go) { store.set("sessionStorage", "rar_ai_bot_open", C.uid); setTimeout(() => leave(j.go), byVoice ? 1200 : 500); }
      return j.log[1];
    } catch (e) { note(e.message); return null; } finally { busy--; draw(); }
  }

  async function act(m, path) {
    if (m.wait) return; m.wait = true; draw();
    try {
      const j = await api(path, "POST", { id: m.id });
      Object.assign(m, j.log[0]); if (path !== "/discard" && C.where.product === m.product) m.reload = true;   /* this page still shows the text from before */
    } catch (e) { note(e.message); } finally { m.wait = false; draw(); }
  }

  /* ---------- 4. voice ---------- */
  const V = {
    on: false, run: 0, rec: null, lang: store.get("localStorage", "rar_ai_bot_lang") === "en" ? "en" : "bn", heard: 0,
    can: () => !!(window.SpeechRecognition || window.webkitSpeechRecognition),
    shut: () => document.featurePolicy?.allowsFeature?.("microphone") === false,   /* the site's own Permissions-Policy header turns the mic off: no browser setting helps */
    show(st, cap) { el("st").textContent = st; el("cap").textContent = cap; el("cap").lang = isBn(cap) ? "bn" : "en"; place(); },
    start() {
      this.stop(); mode = "voice"; unread = 0;
      if (!this.can()) { this.show("Voice নেই", "এই browser কথা শুনতে পারে না। Chrome বা Edge-এ চেষ্টা করুন, অথবা chat-এ লিখুন।"); return draw(); }
      if (this.shut()) { this.show("Mic বন্ধ", "এই site-এ mic বন্ধ আছে। Chat-এ লিখুন।"); return draw(); }
      this.on = true; this.heard = Date.now(); draw(); this.listen(++this.run);
    },
    stop() { Hold.drop(); this.on = false; this.run++; const r = this.rec; this.rec = null; try { r?.abort(); } catch { } try { window.speechSynthesis?.cancel(); window.RARBOT_TTS?.stop(); } catch { } bot.classList.remove("say"); },
    pause(cap) { this.stop(); this.show("Mic বন্ধ আছে", cap); draw(); },
    listen(id) {
      if (id !== this.run) return;
      const r = this.rec = new (window.SpeechRecognition || window.webkitSpeechRecognition)(); let fin = "", part = "", err = "";
      r.lang = this.lang === "bn" ? "bn-BD" : "en-US"; r.interimResults = true; r.continuous = false; r.maxAlternatives = 1;
      this.show("শুনছি…", "বলুন। কথা browser-এর voice service-এ যায়।");
      r.onresult = e => { if (id !== this.run) return; let t = ""; for (const x of e.results) { t += x[0].transcript; if (x.isFinal) fin = t; } part = t; this.show("আপনি বলছেন…", t); };
      r.onerror = e => { err = e.error; };
      r.onend = async () => {
        if (id !== this.run) return;
        fin = (fin || (err ? "" : part)).trim();   /* some phones end without a final result: keep the words already shown */
        if (fin) { this.heard = Date.now(); this.show("ভাবছি…", fin); const a = await send(fin, true); if (id !== this.run) return; if (!a) return this.pause(msgs.at(-1)?.t || GONE); await this.speak(a.t, id); if (id !== this.run) return; this.heard = Date.now(); return this.listen(id); }
        if (["not-allowed", "service-not-allowed"].includes(err)) return this.pause("Mic-এর অনুমতি পাওয়া যায়নি। Browser-এর address bar থেকে mic চালু করুন, অথবা chat-এ লিখুন।");
        if (err === "audio-capture") return this.pause("কোনো mic পাওয়া যায়নি।");
        if (err === "network" || err === "language-not-supported") return this.pause("Browser-এর voice service কাজ করছে না। একটু পরে চেষ্টা করুন, অথবা chat-এ লিখুন।");
        if (Date.now() - this.heard > 40000) return this.pause("অনেকক্ষণ কোনো কথা শুনিনি, তাই mic বন্ধ করেছি।");
        setTimeout(() => this.listen(id), 300);
      };
      try { r.start(); } catch (e) { this.pause(String(e.message || e)); }
    },
    speak(text, id) {
      this.show("বলছি…", text); bot.classList.add("say");
      const words = text.replace(/৳\s?/g, "").replace(/•/g, "").replace(/([\d,]+\d)/g, n => n.replace(/,/g, "")).replace(/\n/g, ". ").slice(0, 400), bn = isBn(text);
      return new Promise(res => {
        let end = 0; const done = () => { clearTimeout(end); if (id === this.run) bot.classList.remove("say"); res(); };
        const read = () => { end = setTimeout(done, clamp(text.length * 45, 1800, 7000)); };   /* no voice for this language: leave time to read it */
        if (window.RARBOT_TTS) return void window.RARBOT_TTS.speak(words, bn ? "bn" : "en").then(done, read);
        const sy = window.speechSynthesis, vs = sy ? sy.getVoices() : [], vo = vs.find(v => v.lang.toLowerCase().startsWith(bn ? "bn" : "en"));
        if (!vo) return read();
        const u = new SpeechSynthesisUtterance(words); u.voice = vo; u.lang = vo.lang; u.onend = done; u.onerror = done; end = setTimeout(() => { sy.cancel(); done(); }, 4000 + words.length * 130); sy.speak(u);
      });
    }
  };
  try { window.speechSynthesis?.getVoices(); } catch { }

  /* ---------- 4b. hold the send button to talk ---------- */
  /* Held down: speech is written into the box. Let go: the mic stops and the text stays, to be read or corrected. A tap sends it. */
  const Hold = {
    down: false, live: false, rec: null, timer: 0, id: 0, note: 0,
    hint(t, ms) { clearTimeout(this.note); el("hint").textContent = t || ""; el("hint").hidden = !t; if (t && ms) this.note = setTimeout(() => this.hint(""), ms); },
    face() { const full = !!el("q").value.trim(), k = this.live || !full ? "mic" : "up", b = el("send"); if (b.dataset.k !== k) { b.dataset.k = k; b.innerHTML = svg(IC[k]); } const l = full ? "পাঠান" : "চাপলে voice-এ কথা, চেপে ধরলে লেখা"; b.title = l; b.setAttribute("aria-label", l); el("f").classList.toggle("rec", this.live); },
    press() { this.down = true; this.timer = setTimeout(() => { this.timer = 0; this.start(); }, 350); },
    start() {
      this.drop(true);
      if (!V.can()) return this.hint("এই browser কথা শুনতে পারে না। Chrome-এ চেষ্টা করুন।", 6000);
      if (V.shut()) return this.hint("এই site-এ mic বন্ধ আছে। এখানে লিখুন।", 6000);
      this.live = true; this.face(); this.hint("শুনছি (browser-এর service)… ছাড়লে থামবে।"); this.listen(this.id);
    },
    listen(id) {
      const r = this.rec = new (window.SpeechRecognition || window.webkitSpeechRecognition)(), before = el("q").value.trim(); let err = "";
      r.lang = V.lang === "bn" ? "bn-BD" : "en-US"; r.interimResults = true; r.continuous = false; r.maxAlternatives = 1;
      r.onstart = () => { if (id === this.id && !this.down) try { r.stop(); } catch { } };   /* let go before the mic was ready */
      r.onresult = e => { if (id !== this.id) return; let t = ""; for (const x of e.results) t += x[0].transcript; const q = el("q"); q.value = (before + " " + t.trim()).trim().slice(0, SHOP ? 300 : 2000); q.scrollLeft = q.scrollWidth; this.face(); };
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
      this.hint(["not-allowed", "service-not-allowed"].includes(err) ? "Mic-এর অনুমতি নেই। Browser-এর settings থেকে এই site-এর mic চালু করে আবার চেপে ধরুন।"
        : err === "audio-capture" ? "কোনো mic পাওয়া যায়নি।" : err && !["no-speech", "aborted"].includes(err) ? "Voice service কাজ করছে না। একটু পরে চেষ্টা করুন।"
        : full ? "লেখাটা দেখে নিন, তারপর চাপলে যাবে।" : "শুনিনি। চেপে ধরে বলুন।", 6000);
    },
    /* true when this release ended a recording (or a hold), so it is not a tap */
    release() {
      if (!this.down) return false; this.down = false; if (this.timer) { clearTimeout(this.timer); this.timer = 0; return false; }
      if (this.live) { if (this.rec) try { this.rec.stop(); } catch { } const id = this.id; setTimeout(() => { if (id === this.id && this.live) { const r = this.rec; this.end(""); try { r?.abort(); } catch { } } }, 2500); }
      return true;
    },
    drop(keep) { clearTimeout(this.timer); this.timer = 0; if (!keep) this.down = false; this.id++; const r = this.rec; this.rec = null; const was = this.live; this.live = false; try { r?.abort(); } catch { } if (was) { this.face(); this.hint(""); } }
  };

  /* ---------- 5. moving, opening, closing ---------- */
  function go(m, focus) {
    V.stop(); mode = m; tipOn = false; store.set("sessionStorage", "rar_ai_bot_open", m === "chat" ? C.uid : 0);
    if (m === "chat") { unread = 0; load(); }
    draw(); if (focus && m === "chat" && matchMedia("(pointer:fine)").matches) el("q").focus(); if (focus && m === "idle") bot.focus({ preventScroll: true });
  }
  let d = null, tapAt = 0;
  bot.addEventListener("pointerdown", e => { if (e.button) return; const a = area(); d = { x: e.clientX, y: e.clientY, l: bot.offsetLeft, t: bot.offsetTop - a.t, a, go: false }; bot.setPointerCapture(e.pointerId); });
  bot.addEventListener("mousedown", e => e.preventDefault()); root.addEventListener("dragstart", e => e.preventDefault());   /* else the browser may start its own drag and cancel ours */
  bot.addEventListener("pointermove", e => {
    if (!d) return; const dx = e.clientX - d.x, dy = e.clientY - d.y; if (!d.go && Math.hypot(dx, dy) < 7) return;
    d.go = true; moved = true; tipOn = false; tip.hidden = true; bot.classList.add("drag"); look(); pos = { x: clamp((d.l + dx - 8) / (d.a.w - W - 16), 0, 1), y: clamp((d.t + dy - 8) / (d.a.h - H - 16), 0, 1) }; place();
  });
  const toggle = () => { moved = true; go(mode === "chat" ? "idle" : "chat", true); };
  const drop = tap => { if (!d) return; const dragged = d.go; d = null; bot.classList.remove("drag"); look(); if (dragged) store.set("localStorage", "rar_ai_bot_pos", pos); if (tap) { tapAt = Date.now(); taps = [...taps, tapAt].filter(x => tapAt - x < 2500); if (taps.length > 4) feel("angry", 4000); if (!dragged) toggle(); } };
  /* a press opens the chat on pointerup: browsers send no click for a tap right after a drag. The click handler is for the keyboard and screen readers. */
  bot.addEventListener("pointerup", () => drop(true)); bot.addEventListener("pointercancel", () => drop(false));
  bot.addEventListener("click", () => { if (Date.now() - tapAt > 700) toggle(); });
  bot.addEventListener("keydown", e => { const s = { ArrowLeft: [-.05, 0], ArrowRight: [.05, 0], ArrowUp: [0, -.05], ArrowDown: [0, .05] }[e.key]; if (!s) return; e.preventDefault(); moved = true; tipOn = false; tip.hidden = true; pos = { x: clamp(pos.x + s[0], 0, 1), y: clamp(pos.y + s[1], 0, 1) }; place(); store.set("localStorage", "rar_ai_bot_pos", pos); });
  chat.addEventListener("keydown", e => { if (e.key === "Escape") go("idle", true); });
  el("again").onclick = () => V.start(); el("x").onclick = () => go("idle", true); el("off").onclick = () => go("idle", true); el("open").onclick = () => go("chat", true);
  el("vl").onclick = () => { V.lang = V.lang === "bn" ? "en" : "bn"; store.set("localStorage", "rar_ai_bot_lang", V.lang); V.on ? V.start() : draw(); };
  el("f").addEventListener("submit", e => { e.preventDefault(); const v = el("q").value.trim(); Hold.drop(); if (v && !busy) { el("q").value = ""; Hold.hint(""); Hold.face(); send(v); } else if (!v) Hold.hint("চেপে ধরে রেখে কথা বলুন, অথবা এখানে লিখুন।", 5000); });
  { const b = el("send"); let held = 0;
    b.addEventListener("mousedown", e => e.preventDefault());        /* keep the keyboard open: closing it would move the button from under the finger */
    b.addEventListener("contextmenu", e => e.preventDefault());
    b.addEventListener("pointerdown", e => { if (e.button) return; held = 0; try { b.setPointerCapture(e.pointerId); } catch { } Hold.press(); });
    for (const t of ["pointerup", "pointercancel", "lostpointercapture"]) b.addEventListener(t, () => { if (Hold.release()) held = Date.now(); });
    b.addEventListener("click", e => { if (Date.now() - held < 700) { e.preventDefault(); held = 0; } else if (!el("q").value.trim() && (e.detail || root.activeElement === b)) { e.preventDefault(); store.set("sessionStorage", "rar_ai_bot_open", 0); V.start(); } }); }   /* a tap on the empty box's mic: talk with the bot (voice mode) */
  el("q").addEventListener("input", () => { if (Hold.live) Hold.drop(); Hold.face(); });
  addEventListener("resize", place); window.visualViewport?.addEventListener("resize", place); window.visualViewport?.addEventListener("scroll", place);
  addEventListener("pagehide", () => V.stop());
  document.addEventListener("visibilitychange", () => {
    if (document.hidden) { if (V.on) V.pause("অন্য জায়গায় যাওয়ায় mic বন্ধ করেছি।"); return; }
    recheck();
  });
  /* back from another tab, or from the browser's page cache: is this still the same person? */
  addEventListener("pageshow", e => { if (e.persisted) recheck(); });
  async function recheck() { if (SHOP || !ready || busy || out) return; try { const j = await api("/log"); if (busy) return; take(j); draw(); } catch { } }

  document.body.append(host);
  if (store.get("sessionStorage", "rar_ai_bot_open") === C.uid) go("chat");
  else { tipOn = store.get("sessionStorage", "rar_ai_bot_hi") !== C.uid; store.set("sessionStorage", "rar_ai_bot_hi", C.uid); draw(); setTimeout(() => { if (tipOn) { tipOn = false; draw(); } }, 9000); }
})();
