import { describe, expect, it } from 'vitest';
import { LIMITS } from '../../../shared/limits';
import { allocate, TRUNCATION_MARKER } from '../../../web/src/features/attachments/budget';
import {
  cleanText,
  detectType,
  extractFile,
  sanitizeName,
  sha256Hex,
} from '../../../web/src/features/attachments/extract';
import {
  buildPayload,
  planAttachments,
  type AttachmentDraft,
} from '../../../web/src/features/attachments/useAttachments';
import { inspectZip } from '../../../web/src/features/attachments/zipGuard';
import { docx, OLE_HEADER, pdf, xlsx, zip } from '../../e2e/docFixtures';

const cp = (s: string) => Array.from(s).length;
const head = (b: Uint8Array | Buffer) => new Uint8Array(b).slice(0, 8);

describe('attachment type detection and names (T80)', () => {
  it('detects by extension and confirms binary formats by magic bytes', () => {
    expect(detectType('a.TXT', head(Buffer.from('x')))).toEqual({ mime: 'text/plain' });
    expect(detectType('a.md', head(Buffer.from('x')))).toEqual({ mime: 'text/markdown' });
    expect(detectType('a.pdf', head(pdf(['x'])))).toEqual({ mime: 'application/pdf' });
    expect(detectType('a.pdf', head(Buffer.from('<html>')))).toEqual({ error: 'corrupt' });
    expect(detectType('a.docx', head(docx(['x'])))).toMatchObject({
      mime: expect.stringContaining('wordprocessingml'),
    });
    expect(detectType('a.docx', head(OLE_HEADER))).toEqual({ error: 'encrypted' });
    expect(detectType('a.xlsx', head(Buffer.from('plain')))).toEqual({ error: 'corrupt' });
    expect(detectType('a.doc', head(OLE_HEADER))).toEqual({ error: 'legacy' });
    expect(detectType('a.xls', head(OLE_HEADER))).toEqual({ error: 'legacy' });
    expect(detectType('a.xlsm', head(Buffer.from('PK')))).toEqual({ error: 'unsupported' });
    expect(detectType('photo.jpg', head(Buffer.from('x')))).toEqual({ error: 'unsupported' });
    expect(detectType('noext', head(Buffer.from('x')))).toEqual({ error: 'unsupported' });
  });

  it('sanitises names: no path, no controls, trimmed, at most 120 code points', () => {
    expect(sanitizeName('C:\\Users\\me\\রিপোর্ট.pdf')).toBe('রিপোর্ট.pdf');
    expect(sanitizeName('../../etc/passwd')).toBe('passwd');
    expect(sanitizeName(' a\u0000b\u2028c.txt ')).toBe('abc.txt');
    expect(cp(sanitizeName(`${'অ'.repeat(130)}.txt`))).toBe(LIMITS.attachmentNameMaxChars);
    expect(sanitizeName('\u0001')).toBe('file');
  });

  it('cleans text: BOM, CRLF, controls, lone surrogates, trailing spaces and long blank runs', () => {
    expect(cleanText('\uFEFFএক\r\nদুই\rতিন\u0000\u0007\n\n\n\nচার  \n\ud800x')).toBe(
      'এক\nদুই\nতিন\n\nচার\nx',
    );
  });

  it('hashes the original bytes with SHA-256', async () => {
    expect(await sha256Hex(new TextEncoder().encode('abc').buffer as ArrayBuffer)).toBe(
      'ba7816bf8f01cfea414140de5dae2223b00361a396177a9cb410ff61f20015ad',
    );
  });
});

describe('zip guard (T80)', () => {
  it('accepts normal Office containers', () => {
    expect(inspectZip(new Uint8Array(docx(['স্টক'])))).toBe('ok');
    expect(inspectZip(new Uint8Array(xlsx([['a', 1]])))).toBe('ok');
  });

  it('refuses declared bombs, too many entries, encrypted entries and non-zips before parsing', () => {
    expect(inspectZip(new Uint8Array(zip({ a: 'x' }, { declaredSize: 0x7fff0000 })))).toBe('tooLarge');
    expect(inspectZip(new Uint8Array(zip({ a: 'x' }, { declaredSize: 0xffffffff })))).toBe('tooLarge');
    const many = Object.fromEntries(Array.from({ length: 12 }, (_, i) => [`f${i}`, 'x']));
    expect(inspectZip(new Uint8Array(zip(many)), { entries: 10, uncompressed: 1e9 })).toBe('tooLarge');
    expect(inspectZip(new Uint8Array(zip({ a: 'x' }, { encryptedFlag: true })))).toBe('encrypted');
    expect(inspectZip(new Uint8Array(Buffer.from('PK not really a zip file at all.....')))).toBe('notZip');
    expect(inspectZip(new Uint8Array(OLE_HEADER))).toBe('notZip');
  });
});

describe('send budget (T80)', () => {
  it('fills files in order and cuts the one that does not fit, with a marker', () => {
    const [a, b, c] = allocate(2_000, ['ক'.repeat(20_000), 'খ'.repeat(20_000), 'গ'.repeat(10)]);
    expect(a).toEqual({ text: 'ক'.repeat(20_000), chars: 20_000, cut: false });
    expect(b?.cut).toBe(true);
    expect(b?.text?.endsWith(TRUNCATION_MARKER)).toBe(true);
    expect(2_000 + (a?.chars ?? 0) + (b?.chars ?? 0)).toBe(LIMITS.turnInputMaxChars);
    expect(cp(b?.text ?? '')).toBe(b?.chars);
    expect(c).toEqual({ text: null, chars: 0, cut: true });
  });

  it('never splits a surrogate pair when cutting', () => {
    const [a] = allocate(31_900, ['🙂'.repeat(500)]);
    expect(a?.text).toMatch(/^(🙂)+\n\[… truncated/u);
  });

  it('plans chips and builds the payload from ready drafts only', () => {
    const ready: AttachmentDraft = {
      id: '00000000-0000-4000-8000-000000000001',
      kind: 'text',
      name: 'a.txt',
      bytes: 3,
      status: 'ready',
      mime: 'text/plain',
      sha256: 'a'.repeat(64),
      text: 'এক',
      fullChars: 2,
    };
    const busy: AttachmentDraft = { id: '2', kind: 'text', name: 'b.pdf', bytes: 9, status: 'extracting' };
    expect(planAttachments(10, [ready, busy]).map((p) => [p.sendChars, p.cut, p.noRoom])).toEqual([
      [2, false, false],
      [0, false, false],
    ]);
    expect(buildPayload(10, [ready, busy])).toEqual([
      {
        id: ready.id,
        kind: 'text',
        name: 'a.txt',
        mime: 'text/plain',
        bytes: 3,
        sha256: 'a'.repeat(64),
        chars: 2,
        text: 'এক',
      },
    ]);
    expect(planAttachments(LIMITS.turnInputMaxChars, [ready])[0]?.noRoom).toBe(true);
    expect(buildPayload(LIMITS.turnInputMaxChars, [ready])).toEqual([]);
  });
});

describe('plain-text extraction (T80)', () => {
  it('decodes UTF-8 and refuses invalid bytes, empty and oversized files', async () => {
    const ok = await extractFile(new File(['\uFEFFলাইন ১\r\nলাইন ২'], 'n.txt'));
    expect(ok).toMatchObject({
      ok: true,
      value: { mime: 'text/plain', text: 'লাইন ১\nলাইন ২', truncated: false },
    });
    expect(await extractFile(new File([new Uint8Array([0x41, 0xff])], 'b.txt'))).toEqual({
      ok: false,
      error: 'notUtf8',
    });
    expect(await extractFile(new File([''], 'e.txt'))).toEqual({ ok: false, error: 'noText' });
    expect(await extractFile(new File(['   \n  '], 'w.csv'))).toEqual({ ok: false, error: 'noText' });
    const big = new File([new Uint8Array(LIMITS.attachmentFileMaxBytes + 1)], 'big.txt');
    expect(await extractFile(big)).toEqual({ ok: false, error: 'tooLarge' });
  });

  it('keeps at most 200,000 characters in memory and flags the cut', async () => {
    const r = await extractFile(new File(['ক'.repeat(200_010)], 'long.md'));
    expect(r.ok && cp(r.value.text)).toBe(200_000);
    expect(r.ok && r.value.truncated).toBe(true);
  });
});

describe('image helpers (T81)', () => {
  it('fits the longest side within 1,600 px without upscaling', async () => {
    const { fitWithin, isImageFile } = await import('../../../web/src/features/attachments/image');
    expect(fitWithin(3000, 2000, 1600)).toEqual({ width: 1600, height: 1067 });
    expect(fitWithin(1080, 1920, 1600)).toEqual({ width: 900, height: 1600 });
    expect(fitWithin(40, 30, 1600)).toEqual({ width: 40, height: 30 });
    expect(isImageFile(new File([''], 'a.HEIC'))).toBe(true);
    expect(isImageFile(new File([''], 'x', { type: 'image/webp' }))).toBe(true);
    expect(isImageFile(new File([''], 'a.pdf', { type: 'application/pdf' }))).toBe(false);
  });

  it('puts at most one ready photo in the payload and never counts it in the text budget', () => {
    const photo: AttachmentDraft = {
      id: '00000000-0000-4000-8000-0000000000aa',
      kind: 'image',
      name: 'r.jpg',
      bytes: 10,
      status: 'ready',
      mime: 'image/jpeg',
      sha256: 'b'.repeat(64),
      dataUrl: 'data:image/jpeg;base64,/9j/',
    };
    const failed: AttachmentDraft = { ...photo, id: 'x', status: 'error', error: 'imageLimit' };
    expect(buildPayload(LIMITS.turnInputMaxChars, [photo, failed])).toEqual([
      {
        id: photo.id,
        kind: 'image',
        name: 'r.jpg',
        mime: 'image/jpeg',
        bytes: 10,
        sha256: 'b'.repeat(64),
        data_url: 'data:image/jpeg;base64,/9j/',
      },
    ]);
    expect(planAttachments(LIMITS.turnInputMaxChars, [photo])[0]?.noRoom).toBe(false);
  });
});
