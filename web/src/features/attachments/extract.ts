/**
 * On-device text extraction (docs/04_TRD.md ADR09 Documents, R29). Raw file
 * bytes never leave the browser: only the extracted text is sent with a turn.
 * Parsers are loaded lazily (never in the initial bundle); PDF parsing runs in
 * pdf.js's own Web Worker. Formulas are not evaluated, macros and embedded
 * objects are ignored, scanned or encrypted files are refused.
 */
import { LIMITS, type AttachmentTextMime } from '../../../../shared/limits';
import { inspectZip } from './zipGuard';

export type ExtractError =
  | 'unsupported' // not one of txt/md/csv/pdf/docx/xlsx
  | 'legacy' // .doc / .xls
  | 'tooLarge' // file bytes or archive size/entries
  | 'encrypted'
  | 'noText' // e.g. a scanned PDF
  | 'corrupt'
  | 'notUtf8';

export interface Extracted {
  mime: AttachmentTextMime;
  text: string;
  /** True when pages, sheets, rows or the in-memory text cap cut the content. */
  truncated: boolean;
}

export type ExtractResult = { ok: true; value: Extracted } | { ok: false; error: ExtractError };

/** Extracted text kept in memory per file; the send budget trims further. */
export const EXTRACT_KEEP_MAX_CHARS = 200_000;

const DOCX = 'application/vnd.openxmlformats-officedocument.wordprocessingml.document';
const XLSX = 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet';

const BY_EXTENSION: Record<string, AttachmentTextMime> = {
  txt: 'text/plain',
  text: 'text/plain',
  log: 'text/plain',
  md: 'text/markdown',
  markdown: 'text/markdown',
  csv: 'text/csv',
  pdf: 'application/pdf',
  docx: DOCX,
  xlsx: XLSX,
};
const LEGACY = new Set([
  'doc',
  'xls',
  'xlsm',
  'xlsb',
  'docm',
  'dot',
  'xlt',
  'ppt',
  'pptx',
  'odt',
  'ods',
  'rtf',
]);

/** The `accept` attribute for the file input. */
export const FILE_ACCEPT =
  '.txt,.md,.markdown,.csv,.pdf,.docx,.xlsx,text/plain,text/markdown,text/csv,application/pdf,' +
  `${DOCX},${XLSX}`;

export function extensionOf(name: string): string {
  const dot = name.lastIndexOf('.');
  return dot > 0 ? name.slice(dot + 1).toLowerCase() : '';
}

/** Type by extension, confirmed by magic bytes for binary formats. */
export function detectType(
  name: string,
  head: Uint8Array,
): { mime: AttachmentTextMime } | { error: ExtractError } {
  const ext = extensionOf(name);
  const isCfb = head[0] === 0xd0 && head[1] === 0xcf && head[2] === 0x11 && head[3] === 0xe0;
  if (LEGACY.has(ext)) return { error: ext === 'doc' || ext === 'xls' ? 'legacy' : 'unsupported' };
  const mime = BY_EXTENSION[ext];
  if (!mime) return { error: 'unsupported' };
  if (mime === DOCX || mime === XLSX) {
    // Password-protected Office files are OLE containers, not ZIP.
    if (isCfb) return { error: 'encrypted' };
    if (head[0] !== 0x50 || head[1] !== 0x4b) return { error: 'corrupt' };
  }
  if (mime === 'application/pdf') {
    const sig = String.fromCharCode(...head.slice(0, 5));
    if (sig !== '%PDF-') return { error: 'corrupt' };
  }
  return { mime };
}

/** Display name: path parts, control characters and surrounding spaces removed; at most 120 code points. */
export function sanitizeName(name: string): string {
  const base = name.split(/[\\/]/).pop() ?? '';
  const clean = Array.from(base)
    .filter((ch) => {
      const cp = ch.codePointAt(0) ?? 0;
      return !(cp <= 0x1f || (cp >= 0x7f && cp <= 0x9f) || cp === 0x2028 || cp === 0x2029);
    })
    .join('')
    .trim();
  const cut = Array.from(clean).slice(0, LIMITS.attachmentNameMaxChars).join('').trim();
  return cut === '' ? 'file' : cut;
}

export async function sha256Hex(bytes: ArrayBuffer): Promise<string> {
  const digest = await crypto.subtle.digest('SHA-256', bytes);
  return Array.from(new Uint8Array(digest), (b) => b.toString(16).padStart(2, '0')).join('');
}

/** Normalises line endings and drops NUL and other controls that are not tab/newline. */
export function cleanText(raw: string): string {
  return (
    raw
      .replace(/^\uFEFF/, '')
      .replace(/\r\n?/g, '\n')
      // eslint-disable-next-line no-control-regex
      .replace(/[\u0000-\u0008\u000B\u000C\u000E-\u001F\u007F]/g, '')
      // Lone surrogates cannot be sent as UTF-8.
      .replace(/[\uD800-\uDBFF](?![\uDC00-\uDFFF])|(?<![\uD800-\uDBFF])[\uDC00-\uDFFF]/g, '')
      .replace(/[ \t]+\n/g, '\n')
      .replace(/\n{3,}/g, '\n\n')
      .trim()
  );
}

function keep(text: string): { text: string; truncated: boolean } {
  const cps = Array.from(text);
  if (cps.length <= EXTRACT_KEEP_MAX_CHARS) return { text, truncated: false };
  return { text: cps.slice(0, EXTRACT_KEEP_MAX_CHARS).join(''), truncated: true };
}

function decodeUtf8(bytes: ArrayBuffer): string | null {
  try {
    return new TextDecoder('utf-8', { fatal: true, ignoreBOM: false }).decode(bytes);
  } catch {
    return null;
  }
}

async function extractPdf(bytes: ArrayBuffer): Promise<ExtractResult> {
  const pdfjs = await import('pdfjs-dist');
  const workerUrl = (await import('pdfjs-dist/build/pdf.worker.min.mjs?url')).default;
  pdfjs.GlobalWorkerOptions.workerSrc = workerUrl;
  const task = pdfjs.getDocument({
    data: new Uint8Array(bytes),
    // Text layer only: no fonts, WebAssembly image decoders, XFA forms or extra fetches.
    disableFontFace: true,
    useSystemFonts: false,
    useWasm: false,
    useWorkerFetch: false,
    enableXfa: false,
    isOffscreenCanvasSupported: false,
    stopAtErrors: false,
  });
  let doc: Awaited<typeof task.promise>;
  try {
    doc = await task.promise;
  } catch (err) {
    const name = (err as { name?: string }).name ?? '';
    return { ok: false, error: name === 'PasswordException' ? 'encrypted' : 'corrupt' };
  }
  try {
    const pages = Math.min(doc.numPages, LIMITS.attachmentPdfMaxPages);
    const parts: string[] = [];
    let length = 0;
    for (let i = 1; i <= pages && length < EXTRACT_KEEP_MAX_CHARS; i += 1) {
      const page = await doc.getPage(i);
      const content = await page.getTextContent();
      let line = '';
      for (const item of content.items) {
        if (!('str' in item)) continue;
        line += item.str;
        if (item.hasEOL) line += '\n';
      }
      parts.push(line);
      length += line.length;
      page.cleanup();
    }
    const text = cleanText(parts.join('\n\n'));
    if (text === '') return { ok: false, error: 'noText' };
    const kept = keep(text);
    return {
      ok: true,
      value: {
        mime: 'application/pdf',
        text: kept.text,
        truncated: kept.truncated || doc.numPages > pages || length >= EXTRACT_KEEP_MAX_CHARS,
      },
    };
  } catch {
    return { ok: false, error: 'corrupt' };
  } finally {
    void task.destroy();
  }
}

async function extractDocx(bytes: ArrayBuffer): Promise<ExtractResult> {
  const mammoth = await import('mammoth');
  try {
    const result = await mammoth.extractRawText({ arrayBuffer: bytes });
    const text = cleanText(result.value);
    if (text === '') return { ok: false, error: 'noText' };
    const kept = keep(text);
    return { ok: true, value: { mime: DOCX, text: kept.text, truncated: kept.truncated } };
  } catch {
    return { ok: false, error: 'corrupt' };
  }
}

type Cell = string | number | boolean | Date | null;

function cellText(value: Cell): string {
  if (value === null) return '';
  if (value instanceof Date) return Number.isNaN(value.getTime()) ? '' : value.toISOString().slice(0, 10);
  // Tabs/newlines inside a cell would break the tab-separated layout.
  return String(value).replace(/[\t\r\n]+/g, ' ');
}

async function extractXlsx(bytes: ArrayBuffer): Promise<ExtractResult> {
  const { default: readXlsxFile } = await import('read-excel-file/browser');
  try {
    // Numbers stay exactly as stored (no float re-formatting); formulas use cached values only.
    const sheets = await readXlsxFile<string>(bytes, { parseNumber: (s: string) => s });
    let truncated = sheets.length > LIMITS.attachmentSheetsMax;
    const blocks: string[] = [];
    for (const sheet of sheets.slice(0, LIMITS.attachmentSheetsMax)) {
      const rows = sheet.data as Cell[][];
      if (rows.length > LIMITS.attachmentRowsPerSheetMax) truncated = true;
      const lines = rows
        .slice(0, LIMITS.attachmentRowsPerSheetMax)
        .map((row) => row.map(cellText).join('\t').replace(/\t+$/, ''))
        .filter((line) => line.trim() !== '');
      if (lines.length > 0) blocks.push(`## ${sheet.sheet}\n${lines.join('\n')}`);
    }
    const text = cleanText(blocks.join('\n\n'));
    if (text === '') return { ok: false, error: 'noText' };
    const kept = keep(text);
    return { ok: true, value: { mime: XLSX, text: kept.text, truncated: truncated || kept.truncated } };
  } catch {
    return { ok: false, error: 'corrupt' };
  }
}

/** Reads, guards and extracts one file. Never throws. */
export async function extractFile(file: File): Promise<ExtractResult & { bytes?: ArrayBuffer }> {
  if (file.size < 1) return { ok: false, error: 'noText' };
  if (file.size > LIMITS.attachmentFileMaxBytes) return { ok: false, error: 'tooLarge' };
  let bytes: ArrayBuffer;
  try {
    bytes = await file.arrayBuffer();
  } catch {
    return { ok: false, error: 'corrupt' };
  }
  const type = detectType(file.name, new Uint8Array(bytes, 0, Math.min(8, bytes.byteLength)));
  if ('error' in type) return { ok: false, error: type.error };
  if (type.mime === DOCX || type.mime === XLSX) {
    const verdict = inspectZip(new Uint8Array(bytes));
    if (verdict === 'tooLarge') return { ok: false, error: 'tooLarge' };
    if (verdict === 'encrypted') return { ok: false, error: 'encrypted' };
    if (verdict === 'notZip') return { ok: false, error: 'corrupt' };
  }
  try {
    let result: ExtractResult;
    if (type.mime === 'application/pdf') result = await extractPdf(bytes);
    else if (type.mime === DOCX) result = await extractDocx(bytes);
    else if (type.mime === XLSX) result = await extractXlsx(bytes);
    else {
      const decoded = decodeUtf8(bytes);
      if (decoded === null) return { ok: false, error: 'notUtf8' };
      const text = cleanText(decoded);
      if (text === '') return { ok: false, error: 'noText' };
      const kept = keep(text);
      result = { ok: true, value: { mime: type.mime, text: kept.text, truncated: kept.truncated } };
    }
    return result.ok ? { ...result, bytes } : result;
  } catch {
    return { ok: false, error: 'corrupt' };
  }
}
