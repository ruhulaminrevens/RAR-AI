import type { ModelEntry } from '../../../../shared/contracts/models';

/**
 * T150 "Auto": this device picks one verified-free model for each Send. The server still checks the
 * chosen model like a hand-picked one, one model answers, and its name is shown under the answer.
 */
export const AUTO_MODEL = 'auto';

const HARD_CHARS = 280;
/** Words that ask for reasoning, dates, sums, comparison, code or research (Bangla and English). */
const HARD_WORDS =
  /কেন|কীভাবে|কিভাবে|ব্যাখ্যা|বিশ্লেষণ|তুলনা|পার্থক্য|হিসাব|গবেষণা|পরিকল্পনা|প্রমাণ|সমাধান|কৌশল|আইন|ইতিহাস|তারিখ|কবে|কত (?:বছর|দিন|মাস|সাল)|কোন সাল|শেষবার|সর্বশেষ|লাস্ট|\b(?:why|how|explain|analy[sz]e|analysis|compare|calculate|research|prove|solve|plan|strategy|debug|formula|code|sql|when|last time|how many (?:years|days|months)|step by step)\b/iu;

export function isHardQuestion(text: string, hasFiles: boolean): boolean {
  return hasFiles || Array.from(text).length > HARD_CHARS || text.includes('```') || HARD_WORDS.test(text);
}

/** First match wins. Small and unnamed models come last: they answer only when nothing else can. */
const HARD_ORDER = [
  /^gemini-(?!.*lite)/,
  /\/glm-/,
  /nemotron-.*ultra/,
  /gpt-oss-120b/,
  /^gemini-/,
  /qwen/,
  /70b/,
];
const QUICK_ORDER = [
  /^gemini-.*lite/,
  /gpt-oss-120b/,
  /qwen/,
  /^gemini-/,
  /70b/,
  /\/glm-/,
  /nemotron-.*ultra/,
];

function rank(id: string, order: RegExp[]): number {
  if (id === 'openrouter/free') return order.length + 1;
  const at = order.findIndex((re) => re.test(id));
  return at < 0 ? order.length : at;
}

/** Best first. `failed` is the model whose answer the person asked to retry: it goes to the end. */
export function autoOrder(
  models: readonly ModelEntry[],
  ask: { text: string; hasFiles: boolean; hasImage: boolean; failed?: string | null | undefined },
): ModelEntry[] {
  const order = isHardQuestion(ask.text, ask.hasFiles) ? HARD_ORDER : QUICK_ORDER;
  const score = (m: ModelEntry) => rank(m.id, order) + (m.id === ask.failed ? 100 : 0);
  return models
    .filter((m) => !ask.hasImage || m.input_modalities.includes('image'))
    .filter((m) => m.provider_id !== 'cloudflare' || !(ask.hasFiles || ask.hasImage))
    .map((m, i) => ({ m, i }))
    .sort((a, b) => score(a.m) - score(b.m) || a.i - b.i)
    .map(({ m }) => m);
}

/** "Z.ai: GLM 5.3 (free)" -> "GLM 5.3"; "openai/gpt-oss-120b" -> "GPT OSS 120B". */
export function shortModelName(m: { id: string; label: string }): string {
  if (m.label !== m.id) return m.label.replace(/\s*\(free\)$/i, '').replace(/^[^:]{1,30}:\s+/, '');
  return (m.id.split('/').pop() ?? m.id)
    .replace(/:free$/, '')
    .split('-')
    .map((p) =>
      /^(?:gpt|oss|glm)$|^\d+b$/.test(p) ? p.toUpperCase() : p.charAt(0).toUpperCase() + p.slice(1),
    )
    .join(' ');
}
