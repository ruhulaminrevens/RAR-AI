import { readdirSync, readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';

const spec = readFileSync(new URL('../../../docs/03_UI_Spec.md', import.meta.url), 'utf8');
const css = readFileSync(new URL('../../../web/src/styles/tokens.css', import.meta.url), 'utf8');

/** Reads `--name: value;` declarations inside the first block matching `selector`. */
function block(selector: string): Record<string, string> {
  const start = css.indexOf(selector);
  const open = css.indexOf('{', start);
  const close = css.indexOf('}', open);
  const vars: Record<string, string> = {};
  for (const m of css.slice(open + 1, close).matchAll(/--([\w-]+):\s*([^;]+);/g))
    vars[m[1] ?? ''] = (m[2] ?? '').trim();
  return vars;
}

function cssName(token: string): string {
  return token
    .replace(/\./g, '-')
    .replace(/([a-z])([A-Z])/g, '$1-$2')
    .toLowerCase();
}

function specColors(): { token: string; light: string; dark: string }[] {
  return [...spec.matchAll(/^\| (color\.\w+) \| (#[0-9A-F]+) \| (#[0-9A-F]+) \|$/gm)].map((m) => ({
    token: m[1] ?? '',
    light: (m[2] ?? '').toLowerCase(),
    dark: (m[3] ?? '').toLowerCase(),
  }));
}

function luminance(hex: string): number {
  const [r, g, b] = [1, 3, 5].map((i) => {
    const c = parseInt(hex.slice(i, i + 2), 16) / 255;
    return c <= 0.03928 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4;
  });
  return 0.2126 * (r ?? 0) + 0.7152 * (g ?? 0) + 0.0722 * (b ?? 0);
}

function contrast(a: string, b: string): number {
  const [hi, lo] = [luminance(a), luminance(b)].sort((x, y) => y - x);
  return ((hi ?? 0) + 0.05) / ((lo ?? 0) + 0.05);
}

describe('design tokens match docs/03_UI_Spec.md exactly (T15)', () => {
  const light = block(":root,\n:root[data-theme='light']");
  const dark = block(":root[data-theme='dark']");
  const system = block(":root:not([data-theme='light']):not([data-theme='dark'])");
  const colors = specColors();

  it('maps all 18 color tokens for light, dark and system-dark', () => {
    expect(colors).toHaveLength(18);
    for (const { token, light: l, dark: d } of colors) {
      expect(light[cssName(token)], token).toBe(l);
      expect(dark[cssName(token)], token).toBe(d);
      expect(system[cssName(token)], token).toBe(d);
    }
    expect(Object.keys(light)).toHaveLength(18);
    expect(Object.keys(dark)).toHaveLength(18);
  });

  it('maps typography, spacing, geometry, layout, z-index and motion tokens', () => {
    const g = block(':root {\n  --font-sans');
    const expected: Record<string, string> = {
      'type-xs': '12px',
      'type-xs-line': '18px',
      'type-sm': '13px',
      'type-sm-line': '20px',
      'type-message': '15px',
      'type-message-line': '23px',
      'type-base': '15px',
      'type-base-line': '23px',
      'type-input': '16px',
      'type-lg': '16px',
      'type-lg-line': '24px',
      'type-xl': '20px',
      'type-xl-line': '28px',
      'space-0': '0px',
      'space-1': '4px',
      'space-2': '8px',
      'space-3': '10px',
      'space-4': '14px',
      'space-6': '20px',
      'space-8': '28px',
      'space-12': '40px',
      'radius-control': '8px',
      'radius-card': '10px',
      'radius-dialog': '12px',
      'radius-composer': '20px',
      'radius-pill': '999px',
      'shadow-overlay': '0 12px 32px #00000033',
      'border-width': '1px',
      'focus-ring': '2px',
      'focus-offset': '2px',
      'layout-sidebar': '264px',
      'layout-content-max': '880px',
      'layout-thread-max': '760px',
      'layout-task-max': '1120px',
      'layout-header': '48px',
      'layout-touch-min': '36px',
      'layout-composer-min': '36px',
      'z-header': '10',
      'z-drawer': '20',
      'z-modal': '30',
      'z-toast': '40',
      'motion-fast': '120ms ease-out',
      'motion-normal': '180ms ease-out',
      'motion-emphasized': '280ms cubic-bezier(0.22, 1, 0.36, 1)',
      'motion-ease': 'cubic-bezier(0.22, 1, 0.36, 1)',
      'shadow-raised': '0 6px 18px #16203d1f',
      'font-sans': "'Noto Sans Bengali', system-ui, sans-serif",
      'font-heading': "'Noto Sans Bengali', system-ui, sans-serif",
      'font-mono': 'ui-monospace, SFMono-Regular, Consolas, monospace',
      'weight-body': '400',
      'weight-label': '500',
      'weight-heading': '600',
    };
    for (const [name, value] of Object.entries(expected)) expect(g[name], name).toBe(value);
  });

  it('maps the compact density for a mouse or trackpad (T147) and keeps touch sizes elsewhere', () => {
    const start = css.indexOf('@media (hover: hover) and (pointer: fine)');
    expect(start).toBeGreaterThan(0);
    const compact = Object.fromEntries(
      [...css.slice(start).matchAll(/--([\w-]+):\s*([^;]+);/g)].map((m) => [m[1], m[2]]),
    );
    expect(compact).toEqual({
      'type-xs': '11px',
      'type-xs-line': '16px',
      'type-sm': '12px',
      'type-sm-line': '18px',
      'type-message': '14px',
      'type-message-line': '21px',
      'type-base': '13px',
      'type-base-line': '20px',
      'type-input': '13px',
      'type-lg': '15px',
      'type-lg-line': '23px',
      'type-xl': '18px',
      'type-xl-line': '26px',
      'space-4': '12px',
      'space-6': '18px',
      'space-8': '24px',
      'space-12': '36px',
      'radius-card': '8px',
      'radius-dialog': '10px',
      'radius-composer': '18px',
      'layout-sidebar': '228px',
      'layout-content-max': '700px',
      'layout-thread-max': '700px',
      'layout-task-max': '1000px',
      'layout-touch-min': '28px',
      'layout-composer-min': '40px',
    });
  });

  it('never declares raw colors outside tokens.css', () => {
    const root = new URL('../../../web/src/', import.meta.url);
    const sources = readdirSync(root, { recursive: true })
      .map(String)
      .filter((f) => f.endsWith('.css') && !f.endsWith('tokens.css'));
    expect(sources.length).toBeGreaterThan(4);
    for (const file of sources) {
      const text = readFileSync(new URL(file, root), 'utf8');
      expect(text, file).not.toMatch(/#[0-9a-fA-F]{3,8}\b|rgba?\(|hsla?\(/);
    }
  });

  it('meets WCAG AA contrast for text pairs in both themes (automated check)', () => {
    const c = Object.fromEntries(colors.map((x) => [x.token, x]));
    const pairs: [string, string, number][] = [
      ['color.text', 'color.bg', 4.5],
      ['color.text', 'color.surface', 4.5],
      ['color.text', 'color.surfaceMuted', 4.5],
      ['color.textMuted', 'color.surface', 4.5],
      ['color.textMuted', 'color.bg', 4.5],
      ['color.onPrimary', 'color.primary', 4.5],
      ['color.primary', 'color.surface', 4.5],
      ['color.danger', 'color.surface', 4.5],
      ['color.success', 'color.surface', 4.5],
      ['color.warning', 'color.surface', 4.5],
      ['color.secondary', 'color.surface', 4.5],
      ['color.text', 'color.userBubble', 4.5],
      ['color.text', 'color.assistantBubble', 4.5],
      ['color.textMuted', 'color.assistantBubble', 4.5],
      ['color.primary', 'color.assistantBubble', 4.5],
      ['color.textMuted', 'color.surfaceMuted', 4.5],
      ['color.primary', 'color.bg', 4.5],
      ['color.primary', 'color.surfaceMuted', 4.5],
      ['color.border', 'color.surface', 3],
      ['color.border', 'color.bg', 3],
      ['color.brand', 'color.bg', 3],
      ['color.focus', 'color.bg', 3],
    ];
    for (const theme of ['light', 'dark'] as const) {
      for (const [fg, bg, min] of pairs) {
        const ratio = contrast(c[fg]?.[theme] ?? '', c[bg]?.[theme] ?? '');
        expect(ratio, `${theme} ${fg} on ${bg} = ${ratio.toFixed(2)}`).toBeGreaterThanOrEqual(min);
      }
    }
  });
});
