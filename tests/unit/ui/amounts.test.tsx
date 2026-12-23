import { renderToStaticMarkup } from 'react-dom/server';
import { describe, expect, it } from 'vitest';
import { Markdown } from '../../../web/src/components/Markdown';
import { splitAmounts } from '../../../web/src/lib/amounts';

const amounts = (text: string) =>
  splitAmounts(text)
    .filter((p) => p.amount)
    .map((p) => p.text);

describe('money amounts in chat text (T144)', () => {
  it.each([
    ['মোট ৳ ১২,৪৫,০০০ বাকি', ['৳ ১২,৪৫,০০০']],
    ['মোট ১২,৪৫,০০০ টাকা বাকি', ['১২,৪৫,০০০ টাকা']],
    ['৫০০ টাকার মাল', ['৫০০ টাকার']],
    ['বিক্রি ৩ লাখ ৫০ হাজার টাকা', ['৩ লাখ ৫০ হাজার টাকা']],
    ['বিক্রি ৩.৫ লাখ টাকা', ['৩.৫ লাখ টাকা']],
    ['Tk. 1,200.50 and BDT 300', ['Tk. 1,200.50', 'BDT 300']],
    ['ক্ষতি -৳500 হয়েছে', ['-৳500']],
    ['Total 4,500/- only', ['4,500/-']],
    ['Cost $20 today', ['$20']],
  ])('finds the amounts in "%s"', (text, expected) => expect(amounts(text)).toEqual(expected));

  it.each([
    '২৩ ডিসেম্বর ২০২৬',
    '৫টি পণ্য, ১০% ছাড়',
    'Invoice 4500',
    '10 takaful plans',
    'টাকা নেই',
    '24/12/2026',
  ])('leaves "%s" alone', (text) => expect(amounts(text)).toEqual([]));

  it('never changes the text itself', () => {
    const text = '৳১০০ + ২০০ টাকা = ৳৩০০\nশেষ';
    expect(
      splitAmounts(text)
        .map((p) => p.text)
        .join(''),
    ).toBe(text);
  });

  it('bolds amounts in answers, but not inside code, links or text that is already bold', () => {
    const html = renderToStaticMarkup(
      <Markdown
        text={'মোট ৳৫০০ টাকা।\n\n**৳৬০০** `৳৭০০` [৳৮০০](https://example.com)\n\n| ক |\n|---|\n| ৳৯০০ |'}
      />,
    );
    expect(html).toContain('<strong>৳৫০০</strong>');
    expect(html).toContain('<td><strong>৳৯০০</strong></td>');
    expect(html).toContain('<code>৳৭০০</code>');
    expect(html).toContain('>৳৮০০</a>');
    expect(html).not.toContain('<strong><strong>');
  });
});
