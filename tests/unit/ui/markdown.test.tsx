import { renderToStaticMarkup } from 'react-dom/server';
import { describe, expect, it } from 'vitest';
import { Markdown } from '../../../web/src/components/Markdown';

const render = (text: string) => renderToStaticMarkup(<Markdown text={text} />);

const HOSTILE = [
  '<script>alert(1)</script>',
  '<img src=x onerror=alert(1)>',
  '<iframe src="https://evil.example"></iframe>',
  '<style>body{display:none}</style>',
  '<a href="javascript:alert(1)">x</a>',
  '[click](javascript:alert(1))',
  '[click](JaVaScRiPt:alert(1))',
  '[click](  javascript:alert(1))',
  '[data](data:text/html;base64,PHNjcmlwdD5hbGVydCgxKTwvc2NyaXB0Pg==)',
  '[vb](vbscript:msgbox(1))',
  '<javascript:alert(1)>',
  '![x](javascript:alert(1))',
  '![tracker](https://evil.example/pixel.png)',
  '[rel](/api/v1/conversations)',
  '<svg onload=alert(1)></svg>',
  '<details open ontoggle=alert(1)>',
  '[x](https://example.com "title" onmouseover=alert(1))',
  '<div onclick="alert(1)">text</div>',
];

describe('safe Markdown rendering (T15)', () => {
  it.each(HOSTILE)('neutralizes %s', (input) => {
    const html = render(input);
    expect(html).not.toMatch(/<script|<iframe|<style|<img|<svg|<details|<div onclick/i);
    // No event-handler attributes inside any tag (literal text is fine: it is escaped).
    expect(html).not.toMatch(/<[^>]*\son\w+=/i);
    expect(html).not.toMatch(/href="(?!https?:|mailto:)/i);
    expect(html).not.toMatch(/(href|src)="[^"]*(javascript|vbscript):/i);
    expect(html).not.toContain('href="data:');
    expect(html).not.toContain('evil.example/pixel.png');
  });

  it('opens safe links in a new tab without opener or referrer', () => {
    expect(render('[ok](https://example.com/a?b=1)')).toContain(
      '<a href="https://example.com/a?b=1" target="_blank" rel="noopener noreferrer nofollow">ok</a>',
    );
  });

  it('shows image alt text instead of loading remote images', () => {
    const html = render('![চার্ট](https://example.com/c.png)');
    expect(html).toContain('[চার্ট]');
    expect(html).not.toContain('<img');
  });

  it('preserves Bengali, emoji, paragraphs, GFM tables and fenced code as text', () => {
    const html = render(
      'প্রথম অনুচ্ছেদ 🙂\n\nদ্বিতীয়\n\n| ক | খ |\n|---|---|\n| ১ | ২ |\n\n```js\nconst a = "<b>";\n```',
    );
    expect(html).toContain('<p>প্রথম অনুচ্ছেদ 🙂</p>');
    expect(html).toContain('<p>দ্বিতীয়</p>');
    expect(html).toContain('<table>');
    expect(html).toMatch(
      /<pre[^>]*><code class="language-js">const a = &quot;&lt;b&gt;&quot;;\n<\/code><\/pre>/,
    );
  });

  it('escapes HTML-looking text inside code spans', () => {
    expect(render('`<script>`')).toContain('<code>&lt;script&gt;</code>');
  });
});
