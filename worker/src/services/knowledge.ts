/**
 * Choosing knowledge notes for a question (T151). Plain word matching in the database, no embeddings and
 * no extra model call: the words of the question are looked up in the titles and texts, rare words count
 * more, and a title counts more than a text.
 */
import { LIMITS } from '../../../shared/limits';

export interface KnowledgeNote {
  title: string;
  body: string;
}

/** Bound parameters per statement stay far below D1's limit of 100. */
export const MAX_TERMS = 16;

const STOP = new Set(
  (
    'the and for with what how who why when where which was are is it its this that these those does did can could ' +
    'you your me my mine our from about into have has had not but all any please tell give show know want need ' +
    'ami amar amake apni apnar tumi tomar kake eta ota kore korte korbo korben koro ache ase ki kivabe kibhabe ' +
    'keno kothay koto kon jonno theke niye bolo bolen din dao ' +
    'আমি আমার আমাকে আমাদের আপনি আপনার তুমি তোমার এটা ওটা এই সেই ওই কী কি কে কেন কীভাবে কিভাবে কোথায় কখন কত কোন ' +
    'জন্য থেকে নিয়ে সাথে সঙ্গে এবং আর বা না নেই আছে ছিল হয় হবে হলো করে করা করতে করব করবো করুন করো বলো বলুন ' +
    'দিন দাও চাই লাগবে যে যা তা সব একটা একটি কিছু মধ্যে সম্পর্কে'
  )
    .normalize('NFC')
    .split(' '),
);

/** Common Bangla endings, longest first, so "প্রজেক্টগুলোর" still finds "প্রজেক্ট". */
const ENDINGS = [
  'গুলোর',
  'গুলোতে',
  'গুলির',
  'গুলো',
  'গুলি',
  'টাকে',
  'টার',
  'টির',
  'টাতে',
  'দের',
  'টা',
  'টি',
  'তে',
  'কে',
  'ের',
  'র',
  'ে',
]
  .map((e) => e.normalize('NFC'))
  .sort((a, b) => b.length - a.length);

/** The words of a question worth looking up: lower case, without common words and Bangla endings. */
export function searchTerms(text: string, max = MAX_TERMS): string[] {
  const terms = new Set<string>();
  // Vowel signs and joiners are marks, not letters, and belong to the word.
  for (const [raw] of text.normalize('NFC').matchAll(/[\p{L}\p{N}][\p{L}\p{N}\p{M}\u200c\u200d]*/gu)) {
    let word = raw.toLowerCase();
    if (STOP.has(word)) continue;
    if (/^[a-z0-9]+$/.test(word)) {
      // Two letters match inside too many words, except written as an abbreviation (HR, VAT, PF).
      if (word.length < 3 && !/^[A-Z][A-Z0-9]$/.test(raw)) continue;
    } else {
      const end = ENDINGS.find((e) => word.endsWith(e) && word.length - e.length >= 3);
      if (end) word = word.slice(0, -end.length);
      if (word.length < 2) continue;
    }
    terms.add(word);
    if (terms.size === max) break;
  }
  return [...terms];
}

export interface Hit {
  id: string;
  /** Term positions found in the title and in the text. */
  title: readonly boolean[];
  body: readonly boolean[];
}

const TITLE_WEIGHT = 3;
/** Words of the previous message help a follow-up question, but never outweigh its own words. */
const PREVIOUS_WEIGHT = 0.4;

/**
 * Note ids for the question, best first. `total` is how many notes the person has; the first `own`
 * terms come from the question itself, the rest from the message before it.
 */
export function rankHits(hits: readonly Hit[], total: number, terms: number, own: number): string[] {
  const weights = Array.from({ length: terms }, (_, i) => {
    const found = hits.filter((h) => h.title[i] || h.body[i]).length;
    return Math.log(1 + total / Math.max(1, found)) * (i < own ? 1 : PREVIOUS_WEIGHT);
  });
  const scored = hits
    .map((h) => ({
      id: h.id,
      score: weights.reduce((n, w, i) => n + (h.title[i] ? w * TITLE_WEIGHT : h.body[i] ? w : 0), 0),
    }))
    .filter((h) => h.score > 0)
    .sort((a, b) => b.score - a.score);
  const best = scored[0]?.score ?? 0;
  return scored
    .filter((h) => h.score >= best * 0.35)
    .slice(0, LIMITS.knowledgeContextNotes)
    .map((h) => h.id);
}
