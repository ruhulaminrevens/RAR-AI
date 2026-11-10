import { describe, expect, it } from 'vitest';
import type { ConversationDetail, Turn } from '../../shared/contracts/conversations';
import {
  collectConversation,
  escapeHtml,
  EXPORT_MAX_BYTES,
  EXPORT_MAX_PAGES,
  safeFileName,
  toHtml,
  toMarkdown,
  type ExportLabels,
} from '../../web/src/features/chat/exportChat';

const labels: ExportLabels = {
  you: 'You',
  assistant: 'Assistant',
  exportedAt: 'Exported',
  partialSize: 'PARTIAL-SIZE',
  partialPages: 'PARTIAL-PAGES',
  attachments: 'Attachments',
  notCompleted: 'Not completed',
  inProgress: 'in progress',
  paid: 'paid',
  free: 'free',
  errorText: (code) => `ERR(${code ?? 'none'})`,
  formatTime: (ms) => `T${ms}`,
};

function turn(n: number, over: Partial<Turn> = {}): Turn {
  return {
    id: `t${n}`,
    conversation_id: 'c',
    input_text: `প্রশ্ন ${n}`,
    output_text: `উত্তর ${n}`,
    requested_model: 'openrouter/free',
    provider_id: 'openrouter',
    actual_model: 'vendor/model:free',
    status: 'completed',
    error_code: null,
    created_at: n,
    finished_at: n,
    retry_of: null,
    ...over,
  };
}

/** Fake API: `total` turns, newest page first, `size` turns per page, like GET /conversations/:id. */
function pager(total: number, size: number, make: (n: number) => Turn = (n) => turn(n)) {
  const calls: (string | null)[] = [];
  const fetcher = async (cursor: string | null): Promise<ConversationDetail> => {
    calls.push(cursor);
    const end = cursor === null ? total : Number(cursor);
    const start = Math.max(0, end - size);
    const turns = Array.from({ length: end - start }, (_, i) => make(start + i + 1));
    return {
      conversation: {
        id: 'c',
        title: 'আমার chat',
        revision: 1,
        created_at: 0,
        updated_at: 0,
      } as ConversationDetail['conversation'],
      turns,
      next_cursor: start > 0 ? String(start) : null,
    };
  };
  return { fetcher, calls };
}

describe('single chat export (T19b)', () => {
  it('collects every page oldest first and says complete', async () => {
    const { fetcher, calls } = pager(250, 100);
    const snap = await collectConversation(fetcher);
    expect(snap.turns.map((t) => t.id)).toEqual(Array.from({ length: 250 }, (_, i) => `t${i + 1}`));
    expect(snap.partial).toBeNull();
    expect(snap.title).toBe('আমার chat');
    expect(calls).toEqual([null, '150', '50']);
  });

  it('a chat over the size cap keeps the newest turns and says partial (size)', async () => {
    const big = 'অ'.repeat(200_000); // 600,000 bytes in UTF-8
    const { fetcher } = pager(10, 100, (n) => turn(n, { output_text: big }));
    const snap = await collectConversation(fetcher);
    expect(snap.partial).toBe('size');
    expect(snap.turns.length).toBe(Math.floor(EXPORT_MAX_BYTES / (600_000 + 30)));
    expect(snap.turns.at(-1)?.id).toBe('t10');
  });

  it('stops after the page cap and says partial (pages)', async () => {
    const { fetcher, calls } = pager(EXPORT_MAX_PAGES + 5, 1);
    const snap = await collectConversation(fetcher);
    expect(snap.partial).toBe('pages');
    expect(calls).toHaveLength(EXPORT_MAX_PAGES);
    expect(snap.turns.at(-1)?.id).toBe(`t${EXPORT_MAX_PAGES + 5}`);
  });

  it('Markdown keeps Bangla, code fences and tables exactly, with model, error and attachment names', () => {
    const md = toMarkdown(
      {
        title: 'শিরোনাম',
        partial: null,
        turns: [
          turn(1, {
            output_text: '```ts\nconst x = 1;\n```\n\n| a | b |\n|---|---|\n| ১ | ২ |',
            attachments: [{ id: 'a', kind: 'text', name: 'হিসাব.xlsx', mime: 'x', bytes: 1, chars: 1 }],
          }),
          turn(2, { status: 'failed', error_code: 'PROVIDER_TIMEOUT', output_text: '' }),
          turn(3, { billing: { mode: 'paid', estimate_micro_usd: 1, actual_micro_usd: 1 } }),
        ],
      },
      labels,
      new Date(5),
    );
    expect(md).toContain('# শিরোনাম');
    expect(md).toContain('```ts\nconst x = 1;\n```');
    expect(md).toContain('| ১ | ২ |');
    expect(md).toContain('Attachments: হিসাব.xlsx');
    expect(md).toContain('vendor/model:free · Not completed: ERR(PROVIDER_TIMEOUT)');
    expect(md).toContain('vendor/model:free · paid');
    expect(md).not.toContain('PARTIAL');
  });

  it('HTML escapes hostile text, has no script or remote URL, and carries its own CSP', () => {
    const evil =
      '<script>alert(1)</script><img src=x onerror=alert(2)> "q" \'s\' & <a href="https://evil.example">x</a>';
    const html = toHtml(
      {
        title: `</title><script>x()</script>`,
        partial: 'size',
        turns: [turn(1, { input_text: evil, output_text: evil })],
      },
      labels,
      new Date(5),
      'bn',
    );
    expect(html).not.toMatch(/<script/i);
    expect(html).not.toMatch(/<img/i);
    expect(html).not.toMatch(/<a /i);
    expect(html).not.toContain('onerror=alert(2)>');
    expect(html).toContain('&lt;script&gt;alert(1)&lt;/script&gt;');
    expect(html).toContain("default-src 'none'; style-src 'unsafe-inline'");
    expect(html).not.toMatch(/(src|href)=["']?https?:/i);
    expect(html).toContain('PARTIAL-SIZE');
    expect(html).toContain('<html lang="bn">');
    expect(escapeHtml(`&<>"'`)).toBe('&amp;&lt;&gt;&quot;&#39;');
  });

  it('file names are ASCII only (Bangla titles stay inside the file) and carry the date', () => {
    const d = new Date('2026-11-10T01:00:00Z');
    expect(safeFileName('আমার হিসাব / ../x\\y:*?', 'md', d)).toBe('rar-ai-chat-x-y-2026-11-10.md');
    expect(safeFileName('বাজেট', 'html', d)).toBe('rar-ai-chat-2026-11-10.html');
    expect(safeFileName('Café Sales Q3', 'md', d)).toBe('rar-ai-chat-cafe-sales-q3-2026-11-10.md');
    expect(safeFileName('a'.repeat(200), 'md', d)).toBe(`rar-ai-chat-${'a'.repeat(50)}-2026-11-10.md`);
  });
});
