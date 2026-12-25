  /* ---------- RAR-AI bot look (integrations/bot/look.js) ----------
     The one place for what every RAR-AI bot looks like: the robot, its faces and colours, and the chat screen (bubbles, time lines,
     typing dots, the arrow to the last message, suggestions a mouse can drag). build.mjs copies this block into each site's bot,
     where the line holding @look stands, so each site still loads one file. Change it here, never in a built copy.
     Nothing here reads data, calls a server or stores anything: the site's bot decides what is said and kept. */
  const LOOK = (() => {
    /* colours: one colour gives all the robot's shades, and its screen stays dark enough for the eyes */
    const hex = v => (typeof v === "string" && /^#[0-9a-f]{6}$/i.test(v)) ? v.toLowerCase() : null;
    const rgb = h => [1, 3, 5].map(i => parseInt(h.slice(i, i + 2), 16));
    const to = c => "#" + c.map(x => Math.round(Math.max(0, Math.min(255, x))).toString(16).padStart(2, "0")).join("");
    const mix = (a, b, t) => { const x = rgb(a), y = rgb(b); return to(x.map((v, i) => v + (y[i] - v) * t)); };
    const lum = h => { const [r, g, b] = rgb(h).map(v => { v /= 255; return v <= .03928 ? v / 12.92 : ((v + .055) / 1.055) ** 2.4; }); return .2126 * r + .7152 * g + .0722 * b; };
    const con = (a, b) => { const x = lum(a), y = lum(b); return (Math.max(x, y) + .05) / (Math.min(x, y) + .05); };
    const fit = (c, bg, toward, min) => { let t = 0, o = c; while (con(o, bg) < min && t < 1) { t = Math.min(1, t + .03); o = mix(c, toward, t); } return o; };

    const W = 76, H = 84, IC = { x: "M6 6l12 12M18 6L6 18", up: "M12 20V5M5 12l7-7 7 7", mic: "M12 3a3 3 0 0 1 3 3v5a3 3 0 0 1-6 0V6a3 3 0 0 1 3-3zM6 11a6 6 0 0 0 12 0M12 17v4", clr: "M21 12a9 9 0 1 1-3-6.7L21 8M21 3v5h-5" };
    const svg = p => `<svg viewBox="0 0 24 24" aria-hidden="true"><path d="${p}"/></svg>`;

    /* faces: [Bangla name, English name, words that ask for it, eyes, mouth, what floats beside the head] on the 100 x 110 robot; screen = 21..79 x 19..59 */
    const ln = (d, w = 4.5) => `<path class="li" d="${d}" stroke-width="${w}"/>`, two = (x, y, r) => `<circle cx="${50 - x}" cy="${y}" r="${r}"/><circle cx="${50 + x}" cy="${y}" r="${r}"/>`;
    const HEART = (x, y) => `<path class="ht" d="M${x} ${y + 7}q-8-6-7-11 2-5 7-1 5-4 7 1 1 5-7 11z"/>`, STAR = x => `<path class="st" d="M${x} 28l2.7 5.6 6.1.8-4.5 4.3 1.2 6.1-5.5-3-5.5 3 1.2-6.1-4.5-4.3 6.1-.8z"/>`;
    const ARC = "M32 38q5-7 10 0M58 38q5-7 10 0", OPEN = `<path d="M41 45h18q-1 11-9 11t-9-11z"/>`, SMILE = ln("M43 48q7 6 14 0", 3.5), say = (t, c) => `<text class="fl ${c}" x="91" y="17">${t}</text>`;
    const FACES = {
      smile: ["হাসিমুখ", "Smile", "হাসিমুখ|স্মাইল|\\bsmil", ln(ARC), SMILE, ""],
      happy: ["খুশি", "Happy", "খুশি|হাসো|হাসি(?!মুখ)|\\bhappy", ln("M31 38q6-9 12 0M57 38q6-9 12 0"), OPEN, ""],
      laugh: ["অট্টহাসি", "Laughing", "অট্টহাসি|লাফিং|\\blaugh", ln("M32 31l9 5-9 5M68 31l-9 5 9 5", 4), OPEN, ""],
      love: ["ভালোবাসা", "Loving", "ভালোবাসা|ভালবাসা|লাভিং|\\blov(e|ing)", HEART(37, 36) + HEART(63, 36), SMILE, HEART(91, 12)],
      excited: ["উত্তেজিত", "Excited", "উত্তেজ|এক্সাইট|\\bexcit", STAR(37) + STAR(63), OPEN, say("!", "am")],
      wink: ["চোখ টেপা", "Wink", "চোখ (টেপ|টিপ|মার)|উইংক|\\bwink", ln("M32 38q5-7 10 0M58 37h10"), ln("M43 48q8 6 14-2", 3.5), ""],
      cool: ["Cool", "Cool", "চশমা|\\bcool\\b", `<path class="dk" d="M27 31h46l-2 8q-2 6-9 6t-10-9h-4q-3 9-10 9t-9-6z"/>` + ln("M33 35l4 5M60 35l4 5", 2), ln("M44 51q7 4 13-2", 3.5), ""],
      shy: ["লজ্জা", "Shy", "লজ্জা|\\bshy|\\bblush", ln("M32 35q5 6 10 0M58 35q5 6 10 0") + `<ellipse class="bl" cx="30" cy="46" rx="5" ry="3"/><ellipse class="bl" cx="70" cy="46" rx="5" ry="3"/>`, ln("M46 49q4 3 8 0", 3.5), ""],
      think: ["ভাবছি", "Thinking", "ভাবুক|\\bthinking", `<circle cx="39" cy="33" r="4.5"/><circle cx="65" cy="33" r="4.5"/>`, ln("M47 50h9", 3.5), `<g class="dts"><circle cx="84" cy="14" r="2.5"/><circle cx="91" cy="9" r="3.2"/><circle cx="99" cy="3" r="4"/></g>`],
      listen: ["মন দিয়ে শোনা", "Listening", "শোনা|\\blistening", two(13, 37, 5.5), ln("M45 50q5 3 10 0", 3.5), ""],
      confused: ["Confused", "Confused", "কনফিউ|বিভ্রান্ত|\\bconfus", `<circle cx="37" cy="38" r="6"/><circle cx="63" cy="39" r="3.5"/>` + ln("M57 30q6-4 12 0", 3), ln("M41 51q4.5-5 9 0t9 0", 3.5), say("?", "am")],
      surprised: ["অবাক", "Surprised", "অবাক|\\bsurpris", two(13, 35, 6) + ln("M32 25q5-3 10 0M58 25q5-3 10 0", 2.5), `<ellipse cx="50" cy="50" rx="4" ry="5"/>`, ""],
      worried: ["চিন্তিত", "Worried", "চিন্তিত|\\bworr", two(12, 39, 4.5) + ln("M31 32l10-4M69 32l-10-4", 3), ln("M43 52q7-5 14 0", 3.5), `<path class="dr" d="M91 4q7 9 0 13-7-4 0-13z"/>`],
      sad: ["মন খারাপ", "Sad", "মন খারাপ|দুঃখ|কান্না|\\bsad\\b|\\bcry", ln("M32 36q5 6 10 0M58 36q5 6 10 0") + `<path class="dr" d="M66 42q5 7 0 10-5-3 0-10z"/>`, ln("M43 53q7-7 14 0", 3.5), ""],
      angry: ["রাগ", "Angry", "রাগ|অ্যাংরি|এংরি|\\bangry", two(12, 40, 4.5) + ln("M29 29l13 6M71 29l-13 6", 4), ln("M42 53q8-7 16 0", 3.5), `<path class="ag" d="M86 5q3 5-1 8M94 3q-3 5 2 8M85 18q4-3 7 1M98 16q-4-1-5 4"/>`],
      sleepy: ["ঘুম", "Sleepy", "ঘুম|\\bsleep", ln("M32 38q5 3 10 0M58 38q5 3 10 0", 4), `<ellipse cx="50" cy="50" rx="3" ry="2.5"/>`, say("z", "zz") + `<text class="fl zz b" x="99" y="7">z</text>`]
    };
    const robot = (id = "g", box = "0 0 100 110") => `<svg viewBox="${box}" aria-hidden="true"><defs><linearGradient id="${id}1" x1="0" y1="0" x2=".6" y2="1"><stop stop-color="#fff"/><stop offset="1" class="c6"/></linearGradient><linearGradient id="${id}2" x1="0" y1="0" x2="0" y2="1"><stop class="c1"/><stop offset="1" class="c2"/></linearGradient></defs>
<g class="all"><path class="c3" d="M17 27 21 7q4-2 5 1l1 21zM83 27 79 7q-4-2-5 1l-1 21z"/><rect class="c7" x="5" y="27" width="18" height="24" rx="9"/><rect class="c7" x="77" y="27" width="18" height="24" rx="9"/>
<path d="M27 70Q10 72 10 88q0 8 7 6 9-4 14-14z" fill="url(#${id}1)"/><path d="M27 64h46q3 24-9 36-14 10-28 0-12-12-9-36z" fill="url(#${id}1)"/><path class="c3" d="M38 78h24q2 13-12 17-14-4-12-17z"/>
<rect x="41" y="4" width="18" height="12" rx="5" fill="#e6eaf7"/><rect x="13" y="9" width="74" height="60" rx="29" fill="url(#${id}1)"/><rect class="c4" x="21" y="19" width="58" height="40" rx="19" fill="url(#${id}2)" stroke-width="2"/><path d="M52 22h9q13 1 15 13-14 1-24-13z" fill="#fff" opacity=".16"/>
<g class="face"></g>
<g class="talk"><rect x="42" y="46" width="3" height="8" rx="1.5"/><rect x="48.5" y="45" width="3" height="10" rx="1.5" style="animation-delay:-.2s"/><rect x="55" y="46" width="3" height="8" rx="1.5" style="animation-delay:-.35s"/></g>
<g class="arm"><path d="M71 84q18 0 25-15 2-9-6-9-11 2-20 13z" fill="url(#${id}1)" stroke="#aeb8da" stroke-width=".8"/></g></g></svg>`;
    /* puts a face on a robot; nothing is redrawn while the face stays the same */
    const wear = (box, k) => { const g = box?.querySelector(".face"); if (!g || !FACES[k] || g.dataset.k === k) return; g.dataset.k = k; const f = FACES[k]; g.innerHTML = `<g class="ey">${f[3]}</g><g class="mo">${f[4]}</g>${f[5]}`; };
    /* [colour, Bangla name, English name, what the swatch shows]; null = the original blue */
    const COLORS = [[null, "আসল নীল", "Original blue", "#3f6bff"], ["#0d9488", "Teal", "Teal"], ["#16a34a", "সবুজ", "Green"], ["#7c3aed", "বেগুনি", "Purple"], ["#db2777", "গোলাপি", "Pink"], ["#dc2626", "লাল", "Red"], ["#ea580c", "কমলা", "Orange"], ["#ca8a04", "সোনালি", "Gold"], ["#334155", "কালো", "Black"]];
    const dye = (box, c) => { c = hex(c); const Wh = "#ffffff", K = "#000000", s = c && fit(c, "#e9fdff", K, 4);
      [["1", s && mix(s, K, .5)], ["2", s], ["3", c && mix(c, K, .08)], ["4", c && mix(c, Wh, .55)], ["6", c && mix(c, Wh, .72)], ["7", c && mix(c, Wh, .5)]].forEach(([k, v]) => v ? box.style.setProperty("--b" + k, v) : box.style.removeProperty("--b" + k)); };
    const BOTCSS = `.c1{stop-color:var(--b1,#1a2fa8)}.c2{stop-color:var(--b2,#3f6bff)}.c6{stop-color:var(--b6,#c3cbe6)}.c3{fill:var(--b3,#15a3af)}.c7{fill:var(--b7,#b4bddb)}.c4{stroke:var(--b4,#5ce1f0)}
.face,.talk{fill:#e9fdff}.li{fill:none;stroke:#e9fdff;stroke-linecap:round;stroke-linejoin:round}.ht{fill:#ff5c93;stroke:#fff;stroke-width:1.2}.st{fill:#ffe066;stroke:#fff;stroke-width:.8;stroke-linejoin:round}.dk{fill:#0b1026;stroke:#e9fdff;stroke-width:1.2}.bl{fill:#ff8fb3}.dr{fill:#8be3ff;stroke:#1a6fb5;stroke-width:.8}.ag{fill:none;stroke:#e11d48;stroke-width:3;stroke-linecap:round}
.dts{fill:var(--b2,#3f6bff);stroke:#fff;stroke-width:.8}.fl{font:800 22px/1 var(--font);text-anchor:middle;paint-order:stroke;stroke:#fff;stroke-width:3px;stroke-linejoin:round}.am{fill:#d97706}.zz{fill:var(--b2,#3f6bff);font-size:17px}.zz.b{font-size:12px}
.ey{transform-box:fill-box;transform-origin:center;animation:blink 5s infinite}
.talk{display:none}.say .talk{display:block}.say .mo{display:none}.talk rect{animation:eq .5s ease-in-out infinite alternate;transform-box:fill-box;transform-origin:center}
.all{animation:bob 3s ease-in-out infinite}.arm{transform-origin:75px 74px;animation:wave 3s ease-in-out infinite}
@keyframes blink{0%,94%,100%{transform:none}97%{transform:scaleY(.1)}}@keyframes eq{from{transform:scaleY(.4)}to{transform:scaleY(1.3)}}
@keyframes bob{50%{transform:translateY(-3px)}}@keyframes wave{0%,60%,100%{transform:rotate(0)}70%,90%{transform:rotate(-14deg)}80%{transform:rotate(8deg)}}
.still *{animation:none!important}@media(prefers-reduced-motion:reduce){*{animation:none!important}}`;
    /* the colour picker: a preview robot that shows its faces when pressed, the swatches and a colour of one's own */
    const PICKCSS = `#p{flex:none;width:92px;padding:8px 4px 4px;border:1px solid var(--line);border-radius:14px;background:var(--surface2);color:var(--mut);font:500 12px/1.3 var(--font);cursor:pointer}#p svg{width:64px;height:70px;overflow:visible;display:block;margin:0 auto 4px}
#c{display:flex;flex-wrap:wrap;gap:4px;margin-top:6px}
#c button,#c label{position:relative;width:36px;height:36px;padding:0;border:0;border-radius:50%;background:none;cursor:pointer;display:grid;place-items:center}#c i{width:26px;height:26px;border-radius:50%;border:1px solid rgba(0,0,0,.15)}
#c .on{box-shadow:inset 0 0 0 2px var(--pri)}#c input{position:absolute;inset:0;width:100%;height:100%;opacity:0;cursor:pointer}#c label i{background:conic-gradient(#f43f5e,#f59e0b,#22c55e,#06b6d4,#6366f1,#d946ef,#f43f5e)}
#c label:focus-within{outline:2px solid var(--pri);outline-offset:2px}`;
    /* preview: a button holding robot() and a span; group: an empty element; get/set: the saved colour (null = original); t(bn, en): wording */
    function picker({ preview, group, get, set, t, pressed }) {
      const names = Object.keys(FACES), own = document.createElement("label"), inp = document.createElement("input"); let i = 0;
      const face = () => { const f = FACES[names[i]]; wear(preview, names[i]); preview.querySelector("span").textContent = t(f[0], f[1]); };
      const paint = () => { const v = hex(get()) || null; dye(preview, v); let hit = false; group.querySelectorAll("button").forEach((b, n) => { const on = COLORS[n][0] === v; hit ||= on; b.className = on ? "on" : ""; b.setAttribute("aria-pressed", on); }); own.className = hit ? "" : "on"; inp.value = v || COLORS[0][3]; };
      const pick = v => { set(hex(v)); paint(); };
      group.textContent = "";
      COLORS.forEach(([v, bn, en, show]) => { const b = document.createElement("button"), d = document.createElement("i"); b.type = "button"; b.title = t(bn, en); b.setAttribute("aria-label", b.title); d.style.background = show || v; b.append(d); b.onclick = () => { pick(v); pressed?.(); }; group.append(b); });
      inp.type = "color"; own.title = t("নিজের পছন্দের রং", "Your own colour"); inp.setAttribute("aria-label", own.title); inp.oninput = () => pick(inp.value); own.append(inp, document.createElement("i")); group.append(own);
      preview.onclick = () => { i = (i + 1) % names.length; face(); }; preview.setAttribute("aria-label", t("মুখের expression দেখুন", "See the faces"));
      face(); paint(); return { paint };
    }

    /* the chat screen; a site adds its own :host colours (--txt --mut --surface --surface2 --line --pri --pri-soft --pri-ink --rd --sh2 --font) and extras.
       --rbz moves the bot above the site's own layers. */
    const CSS = `:host{all:initial;font:400 14px/1.5 var(--font);color:var(--txt);-webkit-font-smoothing:antialiased;text-rendering:optimizeLegibility}
:host([hidden]),[hidden]{display:none!important}
@media print{:host{display:none!important}}
*{box-sizing:border-box;min-width:0}button,input,select{font:inherit;color:inherit;margin:0}button{cursor:pointer}
:focus-visible{outline:2px solid var(--pri);outline-offset:2px}
#chat{--bub:color-mix(in srgb,var(--txt) 9%,var(--surface))}#bot,#chat,#voice,#tip{position:fixed;z-index:var(--rbz,55)}
#bot{width:${W}px;height:${H}px;padding:0;border:0;background:none;touch-action:none;cursor:grab;user-select:none;-webkit-user-select:none;-webkit-tap-highlight-color:transparent;border-radius:28px;z-index:calc(var(--rbz,55) + 1)}
#bot:focus-visible{outline:0}#bot:focus-visible>svg{transform:scale(1.06)}   /* no ring round the robot: the keyboard focus shows as a slightly bigger robot */
#bot.drag{cursor:grabbing}#bot>svg{width:100%;height:100%;display:block;pointer-events:none;overflow:visible;filter:drop-shadow(0 4px 8px rgba(17,23,51,.28))}
#bot.drag .all{animation:none;transform:rotate(-6deg);transform-origin:50% 50%}
.ring{position:absolute;inset:6px 2px;border-radius:50%;border:3px solid var(--b3,#15b8c4);opacity:0;pointer-events:none}
#bot.live .ring{animation:ring 1.6s ease-out infinite}#bot.live .ring+.ring{animation-delay:.8s}
#n{position:absolute;top:0;right:0;min-width:22px;height:22px;border-radius:99px;background:#be123c;color:#fff;font-size:12px;line-height:22px;padding:0 6px;font-weight:600}
@keyframes ring{0%{transform:scale(.8);opacity:.9}100%{transform:scale(1.4);opacity:0}}
#chat,#voice{background:var(--surface);border:1px solid var(--line);box-shadow:var(--sh2)}
#chat{border-radius:20px;display:flex;flex-direction:column;overflow:hidden;--top:46px;--dock:84px}@media(pointer:coarse){#chat{--top:50px;--dock:92px}}
/* two slabs of liquid glass, as wide as the window, lie on the messages: the header and the dock with the text box. --top and --dock are the room they take.
   A bright rim above, a shaded one below and a soft shadow give the depth */
.hd,#ft{position:relative;z-index:2;flex:none;background:linear-gradient(170deg,color-mix(in srgb,var(--surface) 78%,transparent),color-mix(in srgb,var(--surface) 54%,transparent) 55%,color-mix(in srgb,var(--pri) 9%,color-mix(in srgb,var(--surface) 66%,transparent)));-webkit-backdrop-filter:blur(10px) saturate(1.9);backdrop-filter:blur(10px) saturate(1.9);
box-shadow:inset 0 0 0 1px var(--rim),inset 1px 2px 2px -1px var(--hi),inset -1px -2px 3px -1px var(--lo),0 0 0 .5px var(--lo),0 8px 20px -8px rgba(17,23,51,.4),0 2px 5px rgba(17,23,51,.08)}
#chat{--hi:color-mix(in srgb,#fff 45%,var(--surface));--rim:color-mix(in srgb,#fff 22%,color-mix(in srgb,var(--surface) 60%,transparent));--lo:color-mix(in srgb,var(--txt) 22%,transparent)}
.hd{display:flex;height:var(--top);align-items:center;gap:8px;padding:0 4px 0 10px}
@supports not ((backdrop-filter:blur(1px)) or (-webkit-backdrop-filter:blur(1px))){.hd,#ft{background:var(--surface)}}@media(prefers-reduced-transparency:reduce){.hd,#ft{background:var(--surface);-webkit-backdrop-filter:none;backdrop-filter:none}}
.hd b{flex:1;font-weight:600;font-size:13px;line-height:1.3}#who{display:block;white-space:nowrap;overflow:hidden;text-overflow:ellipsis}#av{flex:none;width:32px;height:32px;border-radius:50%;background:var(--pri-soft);display:grid;place-items:center;padding:0;border:0}#av svg{width:27px;height:23px;overflow:hidden}#av .all{animation:none}.hd small{display:block;font-size:11px;font-weight:400;color:var(--mut);white-space:nowrap;overflow:hidden;text-overflow:ellipsis}
.ic{width:40px;height:40px;border:0;background:none;border-radius:10px;display:grid;place-items:center;flex:none}.ic:hover{background:var(--surface2)}.ic+.ic{margin-left:-8px}#x{color:#ef5b6b}#x:hover{background:none;color:#dc2626}
.ic svg,#f svg{width:18px;height:18px;stroke:currentColor;fill:none;stroke-width:2;stroke-linecap:round;stroke-linejoin:round}
#mid{flex:1;min-height:0;position:relative;display:flex;margin:calc(-1*var(--top)) 0 calc(-1*var(--dock))}#look{position:relative;z-index:2;background:var(--surface)}
#log{flex:1;overflow-y:auto;-webkit-mask-image:linear-gradient(transparent 4px,#000 40px,#000 calc(100% - 40px),transparent calc(100% - 4px));mask-image:linear-gradient(transparent 4px,#000 40px,#000 calc(100% - 40px),transparent calc(100% - 4px));padding:calc(var(--top) + 2px) 14px calc(var(--dock) + 10px);display:flex;flex-direction:column;overscroll-behavior:contain;-webkit-overflow-scrolling:touch;outline-offset:-2px;scrollbar-width:thin;scrollbar-color:color-mix(in srgb,var(--mut) 45%,transparent) transparent}
.tm{align-self:center;margin:10px 0 5px;font-size:10.5px;color:var(--mut)}.tm b{font-weight:600}
.m{max-width:84%;display:flex;flex-direction:column;align-items:flex-start;align-self:flex-start;margin-top:2px;transform-origin:0 100%}.m.me{align-self:flex-end;align-items:flex-end;transform-origin:100% 100%}.m.top{margin-top:8px}
.bb{position:relative;max-width:100%;padding:6px 12px;border-radius:16px;font-size:13px;line-height:1.5;white-space:pre-line;overflow-wrap:anywhere;background:var(--bub)}
.me .bb{background:#4f46e5;color:#fff}.bb b{font-weight:600;white-space:nowrap;color:var(--pri-ink)}
.bb i{font-style:normal;display:block;padding-left:13px;text-indent:-13px}.bb i+i{margin-top:3px}
.end .bb::after{content:"";position:absolute;left:-5px;bottom:0;width:14px;height:16px;background:var(--bub);clip-path:path("M14 0H5C5 9 4 13 0 16 6 16 11 14 14 11Z")}.end.me .bb::after{left:auto;right:-5px;transform:scaleX(-1);background:#4f46e5}
@media(pointer:coarse){.bb{font-size:13.5px}}.m small{font-size:10.5px;line-height:1.4;color:var(--mut);margin:3px 6px 0}.m .ac{display:flex;flex-wrap:wrap;gap:6px;margin-top:6px}.m .bt{min-height:32px;border-radius:99px;font-size:12.5px}@media(pointer:coarse){.m .bt{min-height:38px}}
.new{animation:msg .34s cubic-bezier(.2,.9,.3,1.15) both}@keyframes msg{from{opacity:0;transform:translateY(14px) scale(.86)}}
.dot3{display:flex;gap:4px;padding:5px 0}.dot3 u{width:7px;height:7px;border-radius:50%;background:var(--mut);animation:dot 1.2s ease-in-out infinite}.dot3 u+u{animation-delay:.18s}.dot3 u+u+u{animation-delay:.36s}@keyframes dot{0%,60%,100%{opacity:.35;transform:none}30%{opacity:1;transform:translateY(-3px)}}
#down,.nx{position:absolute;border:1px solid var(--line);border-radius:50%;background:var(--surface);box-shadow:0 2px 8px rgba(17,23,51,.16);display:grid;place-items:center;padding:0}
#down{right:12px;bottom:calc(var(--dock) + 8px);width:36px;height:36px}#down svg,.nx svg{width:16px;height:16px;stroke:currentColor;fill:none;stroke-width:2.2;stroke-linecap:round;stroke-linejoin:round}
.bt{border:1px solid var(--line);border-radius:10px;background:var(--surface2);min-height:44px;padding:0 14px;font-size:14px}.bt.pri{background:#4f46e5;border-color:#4f46e5;color:#fff;font-weight:600}
.bt:disabled{opacity:.6;cursor:default}
#cw{position:relative;padding-top:6px}#chips{display:flex;gap:6px;padding:0 10px 6px;overflow-x:auto;scrollbar-width:none;overscroll-behavior-x:contain}#chips::-webkit-scrollbar{display:none}
#chips button{flex:none;border:0;background:var(--pri-soft);color:var(--pri-ink);border-radius:99px;min-height:26px;padding:0 11px;font-size:12px;user-select:none;-webkit-user-select:none}#chips button:active{transform:scale(.96)}
.nx{display:none;top:7px;width:24px;height:24px}#nl{left:6px}#nr{right:6px}@media(hover:hover) and (pointer:fine){#chips{cursor:grab}#chips.grab,#chips.grab button{cursor:grabbing}#cw.l #nl,#cw.r #nr{display:grid}#cw.r #chips{-webkit-mask-image:linear-gradient(90deg,#000 calc(100% - 64px),transparent calc(100% - 20px));mask-image:linear-gradient(90deg,#000 calc(100% - 64px),transparent calc(100% - 20px))}#cw.l #chips{-webkit-mask-image:linear-gradient(270deg,#000 calc(100% - 64px),transparent calc(100% - 20px));mask-image:linear-gradient(270deg,#000 calc(100% - 64px),transparent calc(100% - 20px))}#cw.l.r #chips{-webkit-mask-image:linear-gradient(90deg,transparent 20px,#000 64px,#000 calc(100% - 64px),transparent calc(100% - 20px));mask-image:linear-gradient(90deg,transparent 20px,#000 64px,#000 calc(100% - 64px),transparent calc(100% - 20px))}}
@media(pointer:coarse){#chips button{min-height:30px}}#f{display:flex;margin:0 8px 7px;border:1px solid color-mix(in srgb,var(--mut) 55%,transparent);border-radius:24px;background:linear-gradient(180deg,color-mix(in srgb,var(--surface2) 80%,transparent),color-mix(in srgb,var(--surface) 80%,transparent));padding:2px 2px 2px 13px;box-shadow:inset 0 2px 4px rgba(17,23,51,.1),0 1px 0 var(--hi);transition:border-color .15s}
#f input{flex:1;border:0;background:none;outline:0;font-size:16px}@media(pointer:fine){#f input{font-size:13px}}#f:focus-within{border-color:var(--pri)}#f button{width:32px;height:32px;border:0;border-radius:50%;background:radial-gradient(circle at 50% 0,#7a73f3,#4f46e5 62%);box-shadow:inset 0 1px 1px rgba(255,255,255,.5),0 3px 8px -2px rgba(55,48,163,.6);color:#fff;display:grid;place-items:center;flex:none;touch-action:none;user-select:none;-webkit-user-select:none;-webkit-touch-callout:none;-webkit-tap-highlight-color:transparent}
@media(pointer:coarse){#f button{width:36px;height:36px}}#f svg{pointer-events:none}#f.rec{border-color:#be123c}#f.rec button{background:#be123c;transform:scale(1.2)}#hint{padding:0 14px 5px;font-size:12px;color:var(--mut)}
#voice{border-radius:16px;padding:10px 14px;z-index:calc(var(--rbz,55) + 2)}#voice>b{font-weight:600;display:flex;align-items:center;gap:8px}#voice>b::before{content:"";width:10px;height:10px;border-radius:50%;background:var(--mut);flex:none}#voice.on>b::before{background:#15b8c4}
#cap{margin:2px 0 8px;min-height:46px;max-height:140px;overflow-y:auto;white-space:pre-line;overflow-wrap:anywhere}#voice>div{display:flex;flex-wrap:wrap;gap:8px}#voice .bt{flex:1 1 auto;padding:0 10px}#off{color:var(--rd)}
#tip{background:#1e1b4b;color:#fff;border-radius:12px;padding:8px 12px;font-size:13px;width:190px;pointer-events:none}
.still #bot.live .ring{opacity:.8}
@media(prefers-reduced-motion:reduce){#bot.live .ring{opacity:.8}}`;
    /* the robot at pos (0..1 of the window's free part a = { w, h, t }), and the open panels: beside it when there is room, else above or
       below it (the side with more room), so a panel never covers the robot and the robot never covers a panel's buttons.
       full: the chat takes the whole window (a phone's keyboard is open) and the robot hides */
    function beside({ w, h, t }, pos, full, bot, chat, ps) {
      const x = 8 + pos.x * (w - W - 16), y = 8 + pos.y * (h - H - 16), r = x + W / 2 < w / 2, room = r ? w - x - W - 16 : x - 16, s = bot.style;
      s.visibility = full ? "hidden" : ""; s.left = x + "px"; s.top = t + y + "px";
      for (const p of ps) {
        if (p.hidden) continue;
        const c = p === chat, q = p.style; if (c) q.width = (full ? w - 16 : Math.min(352, w - 24)) + "px"; else if (p.id == "voice") q.width = Math.min(270, w - 16) + "px";
        const pw = p.offsetWidth, st = room < pw || c && w < 600;
        if (c) q.height = (full ? h - 16 : Math.min(490, st ? Math.max(y, h - y - H) - 16 : h - 24)) + "px";
        const ph = p.offsetHeight, l = st ? x + W / 2 - pw / 2 : r ? x + W + 8 : x - pw - 8, tp = st ? (y > h - y - H ? y - ph - 8 : y + H + 8) : y + H / 2 - ph / 2;
        q.left = Math.max(8, Math.min(l, w - pw - 8)) + "px"; q.top = t + Math.max(8, Math.min(tp, h - ph - 8)) + "px";
      }
    }

    /* the bot and its two panels; max: longest message; panel: html of a panel under the header (a colour picker), opened by a header button showing panelIcon */
    const html = ({ max = 1000, panel = "", panelIcon = "" } = {}) => `<div id="w"><div id="tip"></div>
<section id="chat" hidden><div class="hd"><button id="av" type="button">${robot("h", "0 2 100 70")}</button><b><span id="who"></span><small id="ctx"></small></b><button class="ic" id="clr" type="button">${svg(IC.clr)}</button>${panel ? `<button class="ic" id="pal" type="button" aria-expanded="false">${svg(panelIcon)}</button>` : ""}<button class="ic" id="x" type="button">${svg(IC.x)}</button></div>
${panel ? `<div id="look" hidden>${panel}</div>` : ""}<div id="mid"><div id="log" role="log" aria-live="polite" tabindex="0"></div><button id="down" type="button" hidden>${svg("M6 9l6 6 6-6")}</button></div>
<div id="ft"><div id="cw"><div id="chips"></div><button class="nx" id="nl" type="button" tabindex="-1" aria-hidden="true">${svg("M15 6l-6 6 6 6")}</button><button class="nx" id="nr" type="button" tabindex="-1" aria-hidden="true">${svg("M9 6l6 6-6 6")}</button></div>
<div id="hint" role="status" hidden></div>
<form id="f"><input id="q" autocomplete="off" maxlength="${max}" enterkeyhint="send"><button id="send">${svg(IC.up)}</button></form></div></section>
<section id="voice" hidden><b id="st" role="status"></b><p id="cap"></p><div><button class="bt" id="open" type="button"></button><button class="bt" id="vl" type="button"></button><button class="bt" id="again" type="button"></button><button class="bt" id="off" type="button"></button></div></section>
<button id="bot" type="button"><span class="ring"></span><span class="ring"></span>
${robot()}<span id="n" hidden></span></button></div>`;

    const mk = (tag, cls, ...kids) => { const e = document.createElement(tag); if (cls) e.className = cls; e.append(...kids); return e; };
    /* amounts stand out, "•" and "1." lines hang; the words themselves stay as they were written. plain: a person's own words, as typed */
    function body(t, plain) {
      const b = mk("div", "bb"), rich = s => plain ? [s] : s.split(/(৳\u00A0?\s?-?[\d,.]*\d|[\d,]*\d(?:\.\d+)?\s?টাকা(?![\u0980-\u09FF]))/).map((x, i) => i % 2 ? mk("b", "", x) : x);
      String(t).split("\n").forEach((l, i, a) => { if (!plain && /^(•|\d+\.) /.test(l)) b.append(mk("i", "", ...rich(l))); else b.append(...rich(l + (i < a.length - 1 && (plain || !/^(•|\d+\.) /.test(a[i + 1])) ? "\n" : ""))); });
      return b;
    }

    /* the list like a phone's messages: a time line after a pause, bubbles of one sender kept together with a tail on the last one.
       Only a line that was not here before moves in; an unchanged list keeps its place.
       bubble(m): the site's own bubble; key(m): what stays the same for one message across redraws; day(date): "আজ", "Today" or a date */
    function chatLog({ log, down, bubble, key = m => m, smooth = () => !matchMedia("(prefers-reduced-motion:reduce)").matches, day, typing }) {
      const seen = new Map(); let fresh = true, dotsAt = 0;   /* seen: when each line first showed, so a redraw goes on with its move instead of cutting it */
      const move = (d, at) => { const ms = Date.now() - at; if (ms < 340) { d.classList.add("new"); d.style.animationDelay = -ms + "ms"; } return ms < 600; };
      const below = () => log.scrollHeight - log.scrollTop - log.clientHeight;
      const seeDown = () => { down.hidden = below() < 120; };
      const time = d => d.toLocaleTimeString("en-US", { hour: "numeric", minute: "2-digit" });
      function draw(msgs, busy) {
        const top = log.scrollTop, near = below() < 60; let last = null, came = null; log.textContent = "";
        msgs.forEach((m, i) => {
          const p = msgs[i - 1], n = msgs[i + 1], far = (a, b) => !a || !b || new Date(b.at) - new Date(a.at) > 6e5, gap = far(p, m), d = bubble(m);
          if (gap && m.at) { const t = new Date(m.at); log.append(mk("div", "tm", mk("b", "", day(t)), " " + time(t))); }
          if (!gap && !p.me !== !m.me) d.classList.add("top"); if (!n ? !(busy && !m.me) : far(m, n) || !n.me !== !m.me) d.classList.add("end");
          const k = key(m, i); if (!seen.has(k)) seen.set(k, fresh ? 0 : Date.now()); if (move(d, seen.get(k))) came = d;
          log.append(d); last = m;
        });
        if (busy) { const d = mk("div", "m typing end" + (last?.me ? " top" : ""), mk("div", "bb", mk("div", "dot3", mk("u"), mk("u"), mk("u")))); d.setAttribute("aria-label", typing()); move(d, dotsAt ||= Date.now()); log.append(d); came = d; } else dotsAt = 0;
        const end = log.scrollHeight - log.clientHeight;
        if (fresh) log.scrollTop = end;
        else { log.scrollTop = top; if (came || near) log.scrollTo({ top: came && !came.classList.contains("me") && !came.classList.contains("typing") ? Math.min(end, came.offsetTop - parseFloat(getComputedStyle(log).paddingTop) - 8) : end, behavior: smooth() ? "smooth" : "auto" }); }
        fresh = false; seeDown();
      }
      log.addEventListener("scroll", seeDown, { passive: true });
      down.onclick = () => log.scrollTo({ top: log.scrollHeight, behavior: smooth() ? "smooth" : "auto" });
      return { draw, reset() { fresh = true; }, seeDown };
    }

    /* suggestions: a finger already moves them; with a mouse they can be dragged, turned with the wheel or moved with the two arrows */
    function chips(cs, cw, nl, nr, smooth = () => !matchMedia("(prefers-reduced-motion:reduce)").matches) {
      const ends = () => { const x = cs.scrollLeft, m = cs.scrollWidth - cs.clientWidth; cw.classList.toggle("l", x > 2); cw.classList.toggle("r", x < m - 2); };
      let g = null, slid = 0;
      cs.addEventListener("scroll", ends, { passive: true });
      cs.addEventListener("wheel", e => { if (Math.abs(e.deltaY) <= Math.abs(e.deltaX) || cs.scrollWidth <= cs.clientWidth) return; e.preventDefault(); cs.scrollLeft += e.deltaY * (e.deltaMode ? 24 : 1); }, { passive: false });
      cs.addEventListener("pointerdown", e => { slid = 0; if (e.pointerType === "mouse" && !e.button) g = { x: e.clientX, s: cs.scrollLeft, id: e.pointerId }; });
      cs.addEventListener("pointermove", e => { if (!g) return; const dx = e.clientX - g.x; if (!slid && Math.abs(dx) < 5) return; if (!slid) { slid = 1; cs.setPointerCapture(g.id); cs.classList.add("grab"); } cs.scrollLeft = g.s - dx; });
      for (const t of ["pointerup", "pointercancel"]) cs.addEventListener(t, () => { g = null; cs.classList.remove("grab"); });
      cs.addEventListener("click", e => { if (slid) { slid = 0; e.stopPropagation(); e.preventDefault(); } }, true);   /* the end of a drag is not a press */
      for (const [b, s] of [[nl, -1], [nr, 1]]) b.onclick = () => cs.scrollBy({ left: s * 180, behavior: smooth() ? "smooth" : "auto" });
      return ends;
    }

    return { W, H, IC, svg, FACES, robot, wear, COLORS, hex, dye, BOTCSS, PICKCSS, picker, CSS, html, mk, body, chatLog, chips, beside };
  })();
