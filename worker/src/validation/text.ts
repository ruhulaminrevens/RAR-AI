/** Unicode-aware text helpers. Lengths count code points, matching SQLite length() on TEXT. */
export function codePointLength(value: string): number {
  return Array.from(value).length;
}

// C0/C1 controls, line/paragraph separators and lone surrogates are not allowed in single-line fields.
function isForbiddenCodePoint(cp: number): boolean {
  return (
    cp <= 0x1f ||
    (cp >= 0x7f && cp <= 0x9f) ||
    cp === 0x2028 ||
    cp === 0x2029 ||
    (cp >= 0xd800 && cp <= 0xdfff)
  );
}

export function isSingleLine(value: string): boolean {
  for (const ch of value) {
    if (isForbiddenCodePoint(ch.codePointAt(0) ?? 0)) return false;
  }
  return true;
}

/** Lowercase canonical UUID (crypto.randomUUID format); mixed case is rejected to avoid duplicates. */
const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/;

export function isUuid(value: unknown): value is string {
  return typeof value === 'string' && UUID_RE.test(value);
}

/** True when the string has no lone UTF-16 surrogates (it can round-trip through UTF-8). */
export function isWellFormedText(value: string): boolean {
  for (const ch of value) {
    const cp = ch.codePointAt(0) ?? 0;
    if (cp >= 0xd800 && cp <= 0xdfff) return false;
  }
  return true;
}
