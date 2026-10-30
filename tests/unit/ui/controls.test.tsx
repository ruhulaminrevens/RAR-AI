import { renderToStaticMarkup } from 'react-dom/server';
import { describe, expect, it } from 'vitest';
import { Button } from '../../../web/src/components/Button';
import { ConfirmDialog } from '../../../web/src/components/ConfirmDialog';
import { TextArea, TextInput } from '../../../web/src/components/Field';
import { InlineAlert } from '../../../web/src/components/InlineAlert';
import { Skeleton } from '../../../web/src/components/Skeleton';
import { I18nProvider } from '../../../web/src/lib/i18n';
import { applyTheme, resolveTheme } from '../../../web/src/lib/theme';

const inBn = (node: React.ReactNode) => renderToStaticMarkup(<I18nProvider locale="bn">{node}</I18nProvider>);

describe('shared controls and states (T15)', () => {
  it('renders a disabled button with an adjacent, linked reason', () => {
    const html = renderToStaticMarkup(
      <Button disabled disabledReason="অফলাইন">
        পাঠান
      </Button>,
    );
    const describedBy = /aria-describedby="([^"]+)"/.exec(html)?.[1];
    expect(html).toContain('disabled=""');
    expect(describedBy).toBeTruthy();
    expect(html).toContain(`id="${describedBy}"`);
    expect(html).toContain('অফলাইন');
  });

  it('keeps the label while loading and marks the button busy', () => {
    const html = renderToStaticMarkup(<Button loading>Saving</Button>);
    expect(html).toContain('aria-busy="true"');
    expect(html).toContain('Saving');
  });

  it('gives icon-only buttons a tooltip from their accessible name', () => {
    expect(
      renderToStaticMarkup(
        <Button iconOnly aria-label="Copy">
          c
        </Button>,
      ),
    ).toContain('title="Copy"');
  });

  it('links field label, hint and error, and marks invalid input', () => {
    const html = renderToStaticMarkup(
      <TextInput label="শিরোনাম" hint="সর্বোচ্চ ১২০" error="একটি শিরোনাম লিখুন।" />,
    );
    const inputId = /<input[^>]*\sid="([^"]+)"/.exec(html)?.[1];
    expect(html).toContain(`for="${inputId}"`);
    expect(html).toContain('aria-invalid="true"');
    const describedBy = /aria-describedby="([^"]+)"/.exec(html)?.[1]?.split(' ') ?? [];
    expect(describedBy).toHaveLength(2);
    for (const id of describedBy) expect(html).toContain(`id="${id}"`);
    expect(renderToStaticMarkup(<TextArea label="বার্তা" />)).toContain('<textarea');
  });

  it('renders alerts with icon and text, safe reference and role by severity', () => {
    const danger = inBn(<InlineAlert tone="danger" heading="ত্রুটি" requestId="abc-123" />);
    expect(danger).toContain('role="alert"');
    expect(danger).toContain('<svg');
    expect(danger).toContain('রেফারেন্স: abc-123');
    expect(danger).not.toContain('বন্ধ করুন');
    const info = inBn(<InlineAlert tone="info" heading="তথ্য" onDismiss={() => undefined} />);
    expect(info).toContain('role="status"');
    expect(info).toContain('বন্ধ করুন');
  });

  it('renders the confirm dialog as a labelled native dialog with Cancel first', () => {
    const html = inBn(
      <ConfirmDialog
        open={false}
        heading="মুছবেন?"
        description="স্থায়ী"
        confirmLabel="মুছুন"
        destructive
        onConfirm={() => undefined}
        onCancel={() => undefined}
      />,
    );
    expect(html).toMatch(/^<dialog[^>]*aria-labelledby="[^"]+"[^>]*aria-describedby="[^"]+"/);
    expect(html.indexOf('বাতিল')).toBeLessThan(html.indexOf('মুছুন</button>'));
  });

  it('hides skeletons from assistive technology', () => {
    expect(renderToStaticMarkup(<Skeleton lines={2} />)).toContain('aria-hidden="true"');
  });
});

describe('theme preference (T15)', () => {
  it('resolves saved preference over system', () => {
    expect(resolveTheme('system', true)).toBe('dark');
    expect(resolveTheme('system', false)).toBe('light');
    expect(resolveTheme('light', true)).toBe('light');
    expect(resolveTheme('dark', false)).toBe('dark');
  });

  it('applies explicit themes and lets CSS follow the OS for system', () => {
    const root = { dataset: {} as DOMStringMap };
    applyTheme(root, 'dark');
    expect(root.dataset.theme).toBe('dark');
    applyTheme(root, 'system');
    expect(root.dataset.theme).toBeUndefined();
  });
});
