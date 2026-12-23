/**
 * Money, account and contact details in a question (T152). A child's question with any of them stays inside
 * its own site. Conservative on purpose: a harmless question that is refused costs less than a leaked one.
 * Names of customers cannot be recognised here; the child checks its own customer list.
 */
const DIGITS = '০১২৩৪৫৬৭৮৯';
const UNIT = '(?:হাজার|লাখ|লক্ষ|কোটি|k|lakhs?|lacs?|crores?|thousand|million)';
const MONEY = '(?:টাকা|টাকার|টাকায়|taka|tk|bdt|৳|usd|dollars?|ডলার|\\$)'.normalize('NFC');
const AMOUNT = new RegExp(
  `(?:${MONEY}\\.?\\s*\\d)|(?:\\d\\s*(?:${UNIT}\\s*)?(?:${MONEY}|/-|/=))|(?:\\d\\s*${UNIT}(?![\\p{L}\\p{M}]))`.normalize(
    'NFC',
  ),
  'iu',
);

export function hasPrivateData(text: string): boolean {
  const plain = text
    .normalize('NFC')
    .replace(/[০-৯]/g, (d) => String(DIGITS.indexOf(d)))
    // A date is not an account number.
    .replace(/\b(?:\d{4}[-/.]\d{1,2}[-/.]\d{1,2}|\d{1,2}[-/.]\d{1,2}[-/.]\d{4})\b/g, ' ');
  return (
    AMOUNT.test(plain) ||
    /\d{1,3}(?:,\d{2,3})+/.test(plain) ||
    /\d(?:[\s.()-]?\d){5,}/.test(plain) ||
    /[^\s@]+@[^\s@]+\.[^\s@]+/.test(plain)
  );
}
