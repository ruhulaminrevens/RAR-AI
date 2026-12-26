/* The Finance bot's question goes page -> here -> RAR-AI. This server checks who asks, keeps private questions in and holds the key.
   Nothing about the user is sent on, and neither the question nor the answer is stored or logged here.

   Secrets (Supabase > Edge Functions > Secrets):
     RAR_AI_URL            https://<RAR-AI host>/api/v1/children/ask
     RAR_AI_CLIENT_ID      the Cloudflare Access service token made for this app only
     RAR_AI_CLIENT_SECRET
     RAR_AI_ROLES          who may ask, e.g. "admin" at first, later "admin,boss,staff". Empty: nobody
     APP_ORIGIN            optional, default https://app.nabiad.com

   Asked: {question, lang, turns?, facts?}. turns are the chat's last lines and facts what the app is (T165); a line with an amount,
   a number, an address or a party's name is dropped here, the question with one stays here. The role comes from the database.

   Answer: 200 {status, answer?, note?}; status is one of
     answer | unknown (no shared note says it) | private (stayed here) | busy | limit | off */
import { hasPrivateData } from "./private-data.js";

const MAX = 500, TRIES = 3, PAGE = 1000, TURNS = 6, FACTS = 20, LINE = 400, FACT_CHARS = 6000;
const norm = s => String(s ?? "").normalize("NFC").toLowerCase().replace(/[^\p{L}\p{M}\p{N}]+/gu, " ").trim();

/* A party's full name, or its first two words when they are long enough to mean that party. */
export function namesParty(question, names) {
  const q = ` ${norm(question)} `;
  return names.some(n => {
    const full = norm(n), two = full.split(" ").slice(0, 2).join(" ");
    return (full.length >= 4 && q.includes(` ${full} `)) || (two.length >= 8 && two.includes(" ") && q.includes(` ${two} `));
  });
}

export function handler({ env, fetch: go = fetch, wait = ms => new Promise(r => setTimeout(r, ms)) }) {
  return async req => {
    const origin = env("APP_ORIGIN") || "https://app.nabiad.com";
    const headers = { "access-control-allow-origin": origin, vary: "Origin", "cache-control": "no-store", "content-type": "application/json; charset=utf-8" };
    const send = (code, body) => new Response(JSON.stringify(body), { status: code, headers });
    if (req.method === "OPTIONS") return new Response(null, { status: 204, headers: { ...headers, "access-control-allow-methods": "POST", "access-control-allow-headers": "authorization, apikey, content-type, x-client-info, x-supabase-api-version" } });
    if (req.method !== "POST") return send(405, { status: "off" });

    /* 1. who asks: Supabase itself checks the session; the role comes from the database, never from the page */
    const base = env("SUPABASE_URL"), auth = req.headers.get("authorization") || "", apikey = req.headers.get("apikey") || env("SUPABASE_ANON_KEY") || "";
    const db = (path, init = {}) => go(base + path, { ...init, headers: { authorization: auth, apikey, "content-type": "application/json", ...init.headers }, signal: AbortSignal.timeout(8000) });
    let user, role;
    try {
      const u = await db("/auth/v1/user");
      if (!u.ok) return send(401, { status: "off" });
      user = await u.json();
      const r = await db("/rest/v1/rpc/my_role", { method: "POST", body: "{}" });
      role = r.ok ? await r.json() : null;
    } catch { return send(503, { status: "off" }); }
    if (user.factors?.some(f => f.status === "verified") && claims(auth).aal !== "aal2") return send(403, { status: "off" });
    if (!role || !(env("RAR_AI_ROLES") || "").split(",").map(s => s.trim()).includes(role)) return send(200, { status: "off" });

    /* 2. what is asked */
    let body; try { body = await req.json(); } catch { body = null; }
    const question = typeof body?.question === "string" ? body.question.normalize("NFC").trim() : "", lang = body?.lang === "en" ? "en" : "bn";
    if (!question || [...question].length > MAX) return send(400, { status: "off" });
    if (hasPrivateData(question)) return send(200, { status: "private" });
    let names; try { names = await parties(db); } catch { return send(200, { status: "off" }); }   /* the list could not be read: the question stays here */
    if (namesParty(question, names)) return send(200, { status: "private" });
    const safe = t => !hasPrivateData(t) && !namesParty(t, names);
    const turns = lines(body.turns, TURNS, x => (x.who === "user" || x.who === "bot") && { who: x.who, text: x.text }).filter(x => safe(x.text));
    let left = FACT_CHARS;
    const facts = lines(body.facts, FACTS, x => ({ text: x.text })).filter(x => safe(x.text) && (left -= [...x.text].length) >= 0);
    const sent = { question, lang, role: ["admin", "boss"].includes(role) ? "admin" : "staff", ...(turns.length && { turns }), ...(facts.length && { facts }) };

    /* 3. RAR-AI */
    const url = env("RAR_AI_URL"), id = env("RAR_AI_CLIENT_ID"), secret = env("RAR_AI_CLIENT_SECRET");
    if (!url || !id || !secret) return send(200, { status: "off" });
    for (let i = 1; ; i++) {
      let code, data;
      try {
        const r = await go(url, { method: "POST", redirect: "manual", signal: AbortSignal.timeout(50000),
          headers: { "content-type": "application/json", "cf-access-client-id": id, "cf-access-client-secret": secret }, body: JSON.stringify(sent) });
        const j = await r.json(); code = r.ok ? null : j?.error?.code || "UNKNOWN"; data = j?.data;
      } catch { code = "UNREACHABLE"; }
      if (!code) return data?.answer ? send(200, { status: "answer", answer: String(data.answer), note: (data.notes || []).slice(0, 3).join(", ") }) : send(200, { status: "unknown" });
      /* only "the owner's own chat is running" is worth a second try: nothing was sent to an AI yet */
      if (code === "BUSY" && i < TRIES) { await wait(2500); continue; }
      if (!["BUSY", "LOCAL_QUOTA", "P3_BLOCKED", "PROVIDER_EMPTY"].includes(code)) console.error("rar-ai-ask", code);
      if (code === "PROVIDER_EMPTY") return send(200, { status: "unknown" });
      return send(200, { status: { BUSY: "busy", PROVIDER_RATE_LIMIT: "busy", LOCAL_QUOTA: "limit", P3_BLOCKED: "private" }[code] || "off" });
    }
  };
}

/* At most n well-formed lines of text, each cut to LINE characters; anything else is left out. */
function lines(list, n, pick) {
  if (!Array.isArray(list)) return [];
  return list.slice(-n).filter(x => x && typeof x.text === "string").map(x => ({ ...x, text: x.text.normalize("NFC").trim().slice(0, LINE) }))
    .filter(x => x.text).map(pick).filter(Boolean);
}
function claims(auth) {
  try { return JSON.parse(atob(auth.split(".")[1].replace(/-/g, "+").replace(/_/g, "/"))); } catch { return {}; }
}
async function parties(db) {
  const names = [];
  for (let from = 0; ; from += PAGE) {
    const r = await db(`/rest/v1/dist_parties?select=name&order=id&limit=${PAGE}&offset=${from}`);
    if (!r.ok) throw new Error("dist_parties " + r.status);
    const rows = await r.json(); names.push(...rows.map(x => x.name));
    if (rows.length < PAGE) return names;
  }
}
