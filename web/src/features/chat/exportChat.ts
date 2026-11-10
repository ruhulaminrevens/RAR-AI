/**
 * Single chat export (T19b, R43). Built entirely in the browser from the
 * person's own conversation, read through the existing owner-scoped API and
 * paged until complete. The export carries only what the person sees in the
 * chat: their messages, the answers, times, model labels, attachment names and
 * error labels. It never contains keys, system instructions, memory text or
 * attachment contents, and nothing is sent anywhere.
 */
import type { ConversationDetail, Turn } from '../../../../shared/contracts/conversations';
import { apiJson } from '../../lib/api';

/** Older pages are fetched 100 turns at a time (the API maximum). */
const PAGE_LIMIT = 100;
/** Hard caps: the file stays small enough to open on a phone. */
export const EXPORT_MAX_BYTES = 2 * 1024 * 1024;
export const EXPORT_MAX_PAGES = 60;

export type PartialReason = 'size' | 'pages';

export interface ExportSnapshot {
  title: string;
  /** Oldest first. */
  turns: Turn[];
  partial: PartialReason | null;
}

/** Labels from the active locale, so the pure builders stay testable. */
export interface ExportLabels {
  you: string;
  assistant: string;
  exportedAt: string;
  partialSize: string;
  partialPages: string;
  attachments: string;
  notCompleted: string;
  inProgress: string;
  paid: string;
  free: string;
  errorText: (code: string | null) => string;
  formatTime: (ms: number) => string;
}

const enc = new TextEncoder();
const sizeOf = (t: Turn) =>
  enc.encode(t.input_text).length +
  enc.encode(t.output_text).length +
  (t.attachments ?? []).reduce((n, a) => n + enc.encode(a.name).length, 0);

type PageFetcher = (cursor: string | null) => Promise<ConversationDetail>;

export const fetchPage =
  (conversationId: string): PageFetcher =>
  (cursor) => {
    const q = new URLSearchParams({ limit: String(PAGE_LIMIT) });
    if (cursor) q.set('cursor', cursor);
    return apiJson<ConversationDetail>(`/api/v1/conversations/${encodeURIComponent(conversationId)}?${q}`);
  };

/**
 * Walks from the newest page toward older ones until there is no cursor or a
 * cap is reached. Turns past a cap are the oldest ones and the snapshot says
 * so; nothing is omitted silently.
 */
export async function collectConversation(fetcher: PageFetcher): Promise<ExportSnapshot> {
  let cursor: string | null = null;
  let title = '';
  let pages: Turn[][] = [];
  let bytes = 0;
  let partial: PartialReason | null = null;
  for (let page = 0; ; page += 1) {
    if (page >= EXPORT_MAX_PAGES) {
      partial = 'pages';
      break;
    }
    const detail: ConversationDetail = await fetcher(cursor);
    title = detail.conversation.title;
    // Inside a page, keep the newest turns that fit.
    const kept: Turn[] = [];
    for (const turn of [...detail.turns].reverse()) {
      const size = sizeOf(turn);
      if (bytes + size > EXPORT_MAX_BYTES) {
        partial = 'size';
        break;
      }
      bytes += size;
      kept.unshift(turn);
    }
    pages = [kept, ...pages];
    if (partial || !detail.next_cursor) break;
    cursor = detail.next_cursor;
  }
  return { title, turns: pages.flat(), partial };
}

export function escapeHtml(text: string): string {
  return text
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&#39;');
}

/**
 * ASCII-only names: some browsers and file systems replace a non-ASCII
 * download name with "download" (seen in Chromium on Linux), so Bangla titles
 * stay inside the file and the name keeps only ASCII letters and digits.
 */
export function safeFileName(title: string, ext: 'md' | 'html', date: Date): string {
  const ascii = title
    .normalize('NFKD')
    .replace(/[^A-Za-z0-9]+/g, '-')
    .replace(/^-+|-+$/g, '')
    .slice(0, 50)
    .replace(/-+$/g, '')
    .toLowerCase();
  const day = date.toISOString().slice(0, 10);
  return `rar-ai-chat-${ascii ? `${ascii}-` : ''}${day}.${ext}`;
}

function answerMeta(t: Turn, l: ExportLabels): string {
  const model = t.actual_model ?? t.requested_model;
  if (t.status === 'completed') return `${model} · ${t.billing ? l.paid : l.free}`;
  if (t.status === 'accepted' || t.status === 'dispatching') return `${model} · ${l.inProgress}`;
  return `${model} · ${l.notCompleted}: ${l.errorText(t.error_code)}`;
}

function partialNote(s: ExportSnapshot, l: ExportLabels): string | null {
  if (s.partial === 'size') return l.partialSize;
  if (s.partial === 'pages') return l.partialPages;
  return null;
}

export function toMarkdown(s: ExportSnapshot, l: ExportLabels, now: Date): string {
  const lines = [`# ${s.title}`, '', `_${l.exportedAt}: ${l.formatTime(now.getTime())}_`, ''];
  const note = partialNote(s, l);
  if (note) lines.push(`> ${note}`, '');
  for (const t of s.turns) {
    lines.push(`## ${l.you} · ${l.formatTime(t.created_at)}`, '', t.input_text, '');
    if (t.attachments?.length) {
      lines.push(`${l.attachments}: ${t.attachments.map((a) => a.name).join(', ')}`, '');
    }
    lines.push(`## ${l.assistant} · ${answerMeta(t, l)}`, '');
    if (t.output_text) lines.push(t.output_text, '');
  }
  return lines.join('\n');
}

const HTML_STYLE =
  'body{margin:0;background:#fff;color:#1a1a1a;font:16px/1.6 system-ui,"Noto Sans Bengali",sans-serif}' +
  'main{max-width:760px;margin:0 auto;padding:24px 16px}h1{font-size:1.5rem;margin:0 0 4px}' +
  '.meta{color:#555;font-size:.85rem}.note{border-left:3px solid #b26a00;padding:8px 12px;background:#fff7e6}' +
  'section{border-top:1px solid #ddd;padding:12px 0}h2{font-size:.9rem;color:#555;margin:0 0 6px}' +
  '.text{white-space:pre-wrap;overflow-wrap:anywhere}' +
  '@media (prefers-color-scheme:dark){body{background:#111;color:#eee}.meta,h2{color:#aaa}section{border-color:#333}' +
  '.note{background:#2a2000}}';

/**
 * Self-contained page: every text node is escaped, there is no script, no
 * external request, and its own CSP forbids anything but its inline style.
 */
export function toHtml(s: ExportSnapshot, l: ExportLabels, now: Date, lang: string): string {
  const e = escapeHtml;
  const parts = [
    '<!doctype html>',
    `<html lang="${e(lang)}"><head><meta charset="utf-8">`,
    '<meta name="viewport" content="width=device-width,initial-scale=1">',
    `<meta http-equiv="Content-Security-Policy" content="default-src 'none'; style-src 'unsafe-inline'">`,
    `<title>${e(s.title)}</title><style>${HTML_STYLE}</style></head><body><main>`,
    `<h1>${e(s.title)}</h1><p class="meta">${e(l.exportedAt)}: ${e(l.formatTime(now.getTime()))}</p>`,
  ];
  const note = partialNote(s, l);
  if (note) parts.push(`<p class="note">${e(note)}</p>`);
  for (const t of s.turns) {
    parts.push(
      '<section>',
      `<h2>${e(l.you)} · ${e(l.formatTime(t.created_at))}</h2>`,
      `<div class="text">${e(t.input_text)}</div>`,
    );
    if (t.attachments?.length) {
      parts.push(
        `<p class="meta">${e(l.attachments)}: ${e(t.attachments.map((a) => a.name).join(', '))}</p>`,
      );
    }
    parts.push(
      `<h2>${e(l.assistant)} · ${e(answerMeta(t, l))}</h2>`,
      `<div class="text">${e(t.output_text)}</div>`,
      '</section>',
    );
  }
  parts.push('</main></body></html>');
  return parts.join('\n');
}
