import { readdirSync } from 'node:fs';
import { expect, it } from 'vitest';

it('keeps extensionless web imports unambiguous on Windows', () => {
  // Vite tries .ts before .tsx, even when only the latter matches the import case.
  const files = readdirSync(new URL('../../../web/src/', import.meta.url), { recursive: true })
    .map(String)
    .filter((file) => /\.tsx?$/.test(file) && !file.endsWith('.d.ts'));
  const seen = new Map<string, string>();
  for (const file of files) {
    const stem = file.replace(/\.tsx?$/, '').toLowerCase();
    expect(seen.get(stem), file).toBeUndefined();
    seen.set(stem, file);
  }
});
