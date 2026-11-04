/**
 * Unicode normalization shared by the browser and the Worker (T18b).
 *
 * Bangla text reaches the app in two encodings depending on the keyboard:
 * য় ড় ঢ় as one code point (U+09DF, U+09DC, U+09DD) or as letter + nukta
 * (U+09AF/U+09A1/U+09A2 + U+09BC), and ো ৌ as one code point (U+09CB, U+09CC)
 * or as U+09C7 + U+09BE / U+09D7. NFC maps both encodings to one form (for
 * য় ড় ঢ় the letter + nukta form, because they are composition exclusions;
 * for ো ৌ the single code point), so titles and search queries compare equal.
 */
export function nfc(value: string): string {
  return value.normalize('NFC');
}
