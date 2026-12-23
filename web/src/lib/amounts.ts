/**
 * Money amounts in chat text (T144): shown in bold, never changed. Only the display uses this;
 * copying and reading aloud use the same characters as before.
 */
const DIGITS = '[0-9০-৯][0-9০-৯,]*(?:\\.[0-9০-৯]+)?';
const SCALE = '\\s?(?:হাজার|লাখ|লক্ষ|কোটি|thousand|lakh|lac|crore|million)(?![\\p{L}\\p{M}])';
// "৩ লাখ ৫০ হাজার" is one amount.
const NUMBER = `(?:${DIGITS}${SCALE}\\s)*${DIGITS}(?:${SCALE})*`;
const SIGN = '(?:[-−]\\s?)?';
const BEFORE = `${SIGN}(?:৳|\\$|(?<![\\p{L}\\p{M}])(?:Tk\\.?|BDT|USD))\\s?${SIGN}${NUMBER}(?:\\s?/[-=])?`;
// "টাকার", "টাকায়" and similar endings stay in one piece with the word.
const AFTER = `${SIGN}${NUMBER}\\s?(?:৳|টাকা[\\p{L}\\p{M}]*|(?:taka|Tk|BDT|USD)(?![\\p{L}\\p{M}])|/[-=](?![0-9০-৯]))`;
const AMOUNT = new RegExp(`${BEFORE}|(?<![0-9০-৯.,/])${AFTER}`, 'giu');

export interface TextPart {
  text: string;
  amount: boolean;
}

/** Splits text into plain parts and money amounts; joining the parts gives the text back. */
export function splitAmounts(text: string): TextPart[] {
  const parts: TextPart[] = [];
  let end = 0;
  for (const match of text.matchAll(AMOUNT)) {
    if (match.index > end) parts.push({ text: text.slice(end, match.index), amount: false });
    parts.push({ text: match[0], amount: true });
    end = match.index + match[0].length;
  }
  if (end < text.length || parts.length === 0) parts.push({ text: text.slice(end), amount: false });
  return parts;
}
