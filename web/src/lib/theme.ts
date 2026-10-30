import type { Theme } from '../../../shared/contracts/settings';

export type ResolvedTheme = 'light' | 'dark';

/** Saved preference wins; `system` follows the OS (docs/03_UI_Spec.md). */
export function resolveTheme(preference: Theme, systemPrefersDark: boolean): ResolvedTheme {
  if (preference === 'light' || preference === 'dark') return preference;
  return systemPrefersDark ? 'dark' : 'light';
}

/**
 * Applies the preference to <html>. `system` removes the attribute so the CSS
 * prefers-color-scheme rule in tokens.css applies on initial load.
 */
export function applyTheme(root: { dataset: DOMStringMap }, preference: Theme): void {
  if (preference === 'system') delete root.dataset.theme;
  else root.dataset.theme = preference;
}

/** Breakpoints from the spec (CSS custom properties cannot be used inside media queries). */
export const BREAKPOINTS = { md: 768, lg: 1200 } as const;
