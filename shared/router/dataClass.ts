/**
 * Data classes and P3 detectors (T103; docs/01_PRD.md R36, docs/04_TRD.md ADR12 "Data classes
 * and egress gate"). Deterministic and pure (Worker, web and tests share it): no model ever
 * decides or lowers a class.
 *
 *   P0 public · P1 personal (default) · P2 confidential business · P3 secrets
 *
 * P3 detectors look for key shapes, Luhn-valid card numbers, private-key blocks, bearer
 * tokens/JWTs and labelled passwords or account numbers (English and Bangla labels). A hit
 * anywhere makes the whole request P3, which never leaves RAR-AI. Findings never carry the
 * matched text, only its kind and count, so they are safe to log or show.
 */
export type DataClass = 'P0' | 'P1' | 'P2' | 'P3';
export type SendableClass = Exclude<DataClass, 'P3'>;

export const DATA_CLASSES: readonly DataClass[] = ['P0', 'P1', 'P2', 'P3'];
const RANK: Record<DataClass, number> = { P0: 0, P1: 1, P2: 2, P3: 3 };

export function maxClass(...classes: DataClass[]): DataClass {
  return classes.reduce<DataClass>((a, b) => (RANK[b] > RANK[a] ? b : a), 'P0');
}

export type SecretKind =
  'api_key' | 'private_key' | 'bearer_token' | 'card_number' | 'password' | 'account_number';

/** Provider and platform key shapes (prefixes from official docs and this app's own tokens). */
const KEY_PATTERNS: RegExp[] = [
  /\bsk-ant-[A-Za-z0-9_-]{16,}/g, // Anthropic (api03 / admin01 …)
  /\bsk-or-v1-[A-Za-z0-9]{16,}/g, // OpenRouter
  /\bsk-(?:proj-|svcacct-|admin-)?[A-Za-z0-9_-]{20,}/g, // OpenAI-style and DeepSeek
  /\bgsk_[A-Za-z0-9]{20,}/g, // Groq
  /\bAIza[0-9A-Za-z_-]{30,}/g, // Google API key
  /\b(?:ghp|gho|ghu|ghs|ghr)_[A-Za-z0-9]{30,}/g, // GitHub tokens
  /\bgithub_pat_[A-Za-z0-9_]{30,}/g,
  /\b(?:AKIA|ASIA)[0-9A-Z]{16}\b/g, // AWS access key id
  /\bxox[abprs]-[A-Za-z0-9-]{10,}/g, // Slack
  /\brar[dp]_[A-Za-z0-9_-]{43}\b/g, // RAR-AI device token / pairing secret
];
const PRIVATE_KEY = /-----BEGIN (?:[A-Z]+ )?PRIVATE KEY-----/g;
const BEARER = /\bBearer\s+[A-Za-z0-9._~+/-]{20,}=*/gi;
const JWT = /\beyJ[A-Za-z0-9_-]{8,}\.eyJ[A-Za-z0-9_-]{8,}\.[A-Za-z0-9_-]{8,}/g;
// "password: x", "pwd=x", "পাসওয়ার্ড: x" — a label followed by a value on the same line.
const PASSWORD =
  /(?:\bpass(?:word|wd|code)\b|\bpwd\b|\bpin\b|পাসওয়ার্ড|পাসওয়ার্ড|গোপন\s*নম্বর|পিন)["']?\s*[:=：]\s*(?:"(?:\\.|[^"\\\r\n])+"|'(?:\\.|[^'\\\r\n])+'|\S{3,})/giu;
// "account no: 1234…" / "হিসাব নম্বর: …" with at least 8 digits after the label.
const ACCOUNT =
  /(?:\baccount\s*(?:no\.?|number|#)|\ba\/c\s*(?:no\.?)?|\biban\b|হিসাব\s*নম্বর|অ্যাকাউন্ট\s*নম্বর|একাউন্ট\s*নম্বর)["']?\s*[:=：#-]?\s*["']?[0-9০-৯][0-9০-৯ -]{6,}[0-9০-৯]/giu;
// 13–19 digits, optionally grouped by spaces or dashes (Bangla digits included).
const CARD_CANDIDATE = /(?<![0-9০-৯])[0-9০-৯](?:[ -]?[0-9০-৯]){12,18}(?![0-9০-৯])/gu;

const toAsciiDigits = (s: string) => s.replace(/[০-৯]/g, (d) => String(d.charCodeAt(0) - 0x09e6));

export function luhnValid(digits: string): boolean {
  if (!/^\d{13,19}$/.test(digits) || /^(\d)\1+$/.test(digits)) return false;
  let sum = 0;
  for (let i = 0; i < digits.length; i += 1) {
    let d = digits.charCodeAt(digits.length - 1 - i) - 48;
    if (i % 2 === 1) {
      d *= 2;
      if (d > 9) d -= 9;
    }
    sum += d;
  }
  return sum % 10 === 0;
}

export interface SecretFinding {
  kind: SecretKind;
  count: number;
}

function count(re: RegExp, text: string): number {
  re.lastIndex = 0;
  return text.match(re)?.length ?? 0;
}

/** Kinds and counts of secrets found; never the matched text. */
export function detectSecrets(text: string): SecretFinding[] {
  const t = text.normalize('NFKC');
  const found = new Map<SecretKind, number>();
  const add = (kind: SecretKind, n: number) => {
    if (n > 0) found.set(kind, (found.get(kind) ?? 0) + n);
  };
  add(
    'api_key',
    KEY_PATTERNS.reduce((n, re) => n + count(re, t), 0),
  );
  add('private_key', count(PRIVATE_KEY, t));
  add('bearer_token', count(BEARER, t) + count(JWT, t));
  add('password', count(PASSWORD, t));
  add('account_number', count(ACCOUNT, t));
  CARD_CANDIDATE.lastIndex = 0;
  let cards = 0;
  for (const m of t.matchAll(CARD_CANDIDATE))
    if (luhnValid(toAsciiDigits(m[0]).replace(/[ -]/g, ''))) cards += 1;
  add('card_number', cards);
  return [...found].map(([kind, n]) => ({ kind, count: n }));
}

export interface ClassifyInput {
  /** Every text that would leave: prompt, history, file text, memory. */
  texts: string[];
  /** Workspace or conversation default (P1 when not set). */
  defaultClass?: SendableClass;
  /** Owner marks on conversations, files or memories that are included (R36: may mark P2). */
  marks?: SendableClass[];
  /** The owner's choice for this request (F27 chip): may raise, never lower below the detected class. */
  requested?: SendableClass;
}

export interface Classification {
  dataClass: DataClass;
  /** The class before the owner's request choice; the floor the chip may not go under. */
  floor: DataClass;
  secrets: SecretFinding[];
  /** True when the owner asked for a lower class than the floor (the floor was kept). */
  loweringRefused: boolean;
}

export function classify(input: ClassifyInput): Classification {
  const secrets = input.texts.flatMap(detectSecrets).reduce<SecretFinding[]>((acc, f) => {
    const hit = acc.find((a) => a.kind === f.kind);
    if (hit) hit.count += f.count;
    else acc.push({ ...f });
    return acc;
  }, []);
  const floor: DataClass =
    secrets.length > 0 ? 'P3' : maxClass(input.defaultClass ?? 'P1', ...(input.marks ?? []));
  const requested = input.requested;
  const loweringRefused = requested !== undefined && RANK[requested] < RANK[floor];
  return {
    dataClass: requested && !loweringRefused ? maxClass(floor, requested) : floor,
    floor,
    secrets,
    loweringRefused,
  };
}

/**
 * Redaction preview for a P2 consent (R36): what will leave, with contact details and long
 * numbers masked so the owner can see the shape without the preview itself spreading them.
 * The preview is shown to the owner only; the request still sends the original text.
 */
export function redactionPreview(text: string, maxChars = 2000): { preview: string; masked: number } {
  let masked = 0;
  const mask = (label: string) => () => {
    masked += 1;
    return `[${label}]`;
  };
  const preview = Array.from(text.normalize('NFKC'))
    .slice(0, maxChars)
    .join('')
    .replace(/[A-Za-z0-9._%+-]+@[A-Za-z0-9.-]+\.[A-Za-z]{2,}/g, mask('email'))
    .replace(/(?:\+?৮৮০|\+?880|০|0)?[1১][3-9৩-৯](?:[ -]?[0-9০-৯]){8}/gu, mask('phone'))
    .replace(/[0-9০-৯](?:[ ,.-]?[0-9০-৯]){5,}/gu, mask('number'));
  return { preview, masked };
}

/** Label that replaces a masked secret (T128a). The UI may show its own localized label. */
export const MASK_LABEL = '[removed]';

/**
 * Replaces every detected secret with `label` (T128a; docs/CHAT_SECRET_PROTECTION_DESIGN.md §4).
 * Works on the NFKC form the detector uses, so the returned text is NFKC-normalized. For labelled
 * passwords the label is masked too. The result never
 * contains a matched span, and nothing is logged; `masked` is the number of replaced spans.
 * For account numbers only the digits are replaced and the label stays.
 */
export function maskSecrets(text: string, label: string = MASK_LABEL): { text: string; masked: number } {
  const t = text.normalize('NFKC');
  const spans: [number, number][] = [];
  const collect = (re: RegExp, valueOnly = false) => {
    re.lastIndex = 0;
    for (const m of t.matchAll(re)) {
      const start = m.index ?? 0;
      let from = start;
      if (valueOnly) {
        const sep = /[:=：#-]\s*|\s+(?=[0-9০-৯])/u.exec(m[0]);
        from = sep ? start + sep.index + sep[0].length : start;
      }
      spans.push([from, start + m[0].length]);
    }
  };
  for (const re of KEY_PATTERNS) collect(re);
  // A private key block is masked to its END line, or to the end of the text if it is cut off.
  PRIVATE_KEY.lastIndex = 0;
  for (const m of t.matchAll(PRIVATE_KEY)) {
    const start = m.index ?? 0;
    const end = /-----END (?:[A-Z]+ )?PRIVATE KEY-----/.exec(t.slice(start));
    spans.push([start, end ? start + end.index + end[0].length : t.length]);
  }
  collect(BEARER);
  collect(JWT);
  // The whole "password: value" is masked: a kept label followed by the mask label would still
  // look like a labelled password to the detector.
  collect(PASSWORD);
  collect(ACCOUNT, true);
  CARD_CANDIDATE.lastIndex = 0;
  for (const m of t.matchAll(CARD_CANDIDATE)) {
    if (luhnValid(toAsciiDigits(m[0]).replace(/[ -]/g, '')))
      spans.push([m.index ?? 0, (m.index ?? 0) + m[0].length]);
  }
  if (spans.length === 0) return { text: t, masked: 0 };
  spans.sort((a, b) => a[0] - b[0] || b[1] - a[1]);
  const merged: [number, number][] = [];
  for (const s of spans) {
    const last = merged[merged.length - 1];
    if (last && s[0] <= last[1]) last[1] = Math.max(last[1], s[1]);
    else merged.push([s[0], s[1]]);
  }
  let out = '';
  let pos = 0;
  for (const [a, b] of merged) {
    out += t.slice(pos, a) + label;
    pos = b;
  }
  return { text: out + t.slice(pos), masked: merged.length };
}
