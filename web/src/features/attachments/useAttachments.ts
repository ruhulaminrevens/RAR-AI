import { useCallback, useRef, useState } from 'react';
import type { AttachmentInput } from '../../../../shared/contracts/conversations';
import { LIMITS } from '../../../../shared/limits';
import { allocate } from './budget';
import { extractFile, sanitizeName, sha256Hex, type ExtractError } from './extract';
import { reencodeImage, type ImageError } from './image';

export interface AttachmentDraft {
  id: string;
  kind: 'text' | 'image';
  name: string;
  bytes: number;
  status: 'extracting' | 'ready' | 'error';
  /** Image only: the re-encoded JPEG as sent, and an object URL for the thumbnail. */
  dataUrl?: string;
  thumbUrl?: string;
  mime?: string;
  sha256?: string;
  /** Extracted text (bounded); never the raw file. */
  text?: string;
  fullChars?: number;
  truncatedAtExtraction?: boolean;
  error?: ExtractError | ImageError | 'imageLimit';
}

export interface PlannedAttachment {
  draft: AttachmentDraft;
  sendChars: number;
  cut: boolean;
  /** Nothing of this file fits in the remaining budget. */
  noRoom: boolean;
}

/** Composer attachment state: extraction runs on the device as soon as a file is chosen. */
export function useAttachments() {
  const [drafts, setDrafts] = useState<AttachmentDraft[]>([]);
  const [limitHit, setLimitHit] = useState(false);
  const live = useRef(new Set<string>());

  const draftsRef = useRef(drafts);
  draftsRef.current = drafts;

  /** `as` decides how a file is read: Camera/Gallery choose 'image', the File item 'text'. */
  const add = useCallback((files: FileList | File[], as: 'text' | 'image' = 'text') => {
    const list = Array.from(files);
    const room = LIMITS.attachmentsPerTurn - draftsRef.current.length;
    setLimitHit(list.length > room);
    const imagesAlready = draftsRef.current.filter((d) => d.kind === 'image').length;
    const accepted = list.slice(0, Math.max(0, room)).map((file, i) => ({
      file,
      draft: {
        id: crypto.randomUUID(),
        kind: as,
        name: sanitizeName(file.name),
        bytes: file.size,
        // One image per turn (R30): extra pictures show why they were not added.
        ...(as === 'image' && imagesAlready + i >= LIMITS.imagesPerTurn
          ? { status: 'error' as const, error: 'imageLimit' as const }
          : { status: 'extracting' as const }),
      } satisfies AttachmentDraft,
    }));
    if (accepted.length === 0) return;
    draftsRef.current = [...draftsRef.current, ...accepted.map((a) => a.draft)];
    setDrafts(draftsRef.current);
    for (const { file, draft } of accepted) {
      if (draft.status === 'error') continue;
      live.current.add(draft.id);
      void (async () => {
        let patch: Partial<AttachmentDraft>;
        if (as === 'image') {
          const encoded = await reencodeImage(file);
          if (encoded.ok) {
            patch = {
              status: 'ready',
              mime: 'image/jpeg',
              bytes: encoded.value.bytes,
              sha256: await sha256Hex(await encoded.value.blob.arrayBuffer()),
              dataUrl: encoded.value.dataUrl,
              thumbUrl: URL.createObjectURL(encoded.value.blob),
            };
          } else {
            patch = { status: 'error', error: encoded.error };
          }
        } else {
          const result = await extractFile(file);
          if (result.ok && result.bytes) {
            patch = {
              status: 'ready',
              mime: result.value.mime,
              sha256: await sha256Hex(result.bytes),
              text: result.value.text,
              fullChars: Array.from(result.value.text).length,
              truncatedAtExtraction: result.value.truncated,
            };
          } else {
            patch = { status: 'error', error: result.ok ? 'corrupt' : result.error };
          }
        }
        if (!live.current.has(draft.id)) {
          if (patch.thumbUrl) URL.revokeObjectURL(patch.thumbUrl);
          return; // removed while extracting
        }
        setDrafts((now) => now.map((d) => (d.id === draft.id ? { ...d, ...patch } : d)));
      })();
    }
  }, []);

  const revoke = (list: AttachmentDraft[]) => {
    for (const d of list) if (d.thumbUrl) URL.revokeObjectURL(d.thumbUrl);
  };

  const remove = useCallback((id: string) => {
    live.current.delete(id);
    setLimitHit(false);
    revoke(draftsRef.current.filter((d) => d.id === id));
    setDrafts((current) => current.filter((d) => d.id !== id));
  }, []);

  const clear = useCallback(() => {
    live.current.clear();
    setLimitHit(false);
    revoke(draftsRef.current);
    setDrafts([]);
  }, []);

  /** Restores chips (e.g. after a send that was refused before acceptance). */
  const restore = useCallback((list: AttachmentDraft[]) => {
    for (const d of list) live.current.add(d.id);
    setDrafts(list);
  }, []);

  /**
   * T128b: rewrites the extracted text of every ready text attachment (e.g. masking secrets).
   * Returns how many replacements `fn` reported; the file itself is never kept or changed.
   */
  const rewriteTexts = useCallback((fn: (text: string) => { text: string; masked: number }) => {
    let total = 0;
    const next = draftsRef.current.map((d) => {
      if (d.kind !== 'text' || d.status !== 'ready' || d.text === undefined) return d;
      const r = fn(d.text);
      if (r.masked === 0) return d;
      total += r.masked;
      return { ...d, text: r.text, fullChars: Array.from(r.text).length };
    });
    draftsRef.current = next;
    setDrafts(next);
    return total;
  }, []);

  return {
    drafts,
    add,
    remove,
    clear,
    restore,
    rewriteTexts,
    limitHit,
    dismissLimit: () => setLimitHit(false),
  };
}

/** How each ready draft fits the budget for the current prompt length. */
export function planAttachments(promptChars: number, drafts: AttachmentDraft[]): PlannedAttachment[] {
  const ready = drafts.filter((d) => d.status === 'ready' && d.kind === 'text');
  const alloc = allocate(
    promptChars,
    ready.map((d) => d.text ?? ''),
  );
  return drafts.map((draft) => {
    const i = ready.indexOf(draft);
    const a = i >= 0 ? alloc[i] : undefined;
    return {
      draft,
      sendChars: a?.chars ?? 0,
      cut: Boolean(a?.cut) || Boolean(draft.truncatedAtExtraction),
      noRoom: Boolean(a && a.text === null),
    };
  });
}

/** The attachments[] payload for POST /turns: extracted text (budget applied) and at most one re-encoded JPEG. */
export function buildPayload(promptChars: number, drafts: AttachmentDraft[]): AttachmentInput[] {
  const ready = drafts.filter((d) => d.status === 'ready' && d.kind === 'text');
  const alloc = allocate(
    promptChars,
    ready.map((d) => d.text ?? ''),
  );
  const out: AttachmentInput[] = [];
  ready.forEach((d, i) => {
    const a = alloc[i];
    if (!a?.text || !d.mime || !d.sha256) return;
    out.push({
      id: d.id,
      kind: 'text',
      name: d.name,
      mime: d.mime,
      bytes: d.bytes,
      sha256: d.sha256,
      chars: a.chars,
      text: a.text,
    });
  });
  const image = drafts.find((d) => d.kind === 'image' && d.status === 'ready' && d.dataUrl && d.sha256);
  if (image?.dataUrl && image.sha256) {
    out.push({
      id: image.id,
      kind: 'image',
      name: image.name,
      mime: 'image/jpeg',
      bytes: image.bytes,
      sha256: image.sha256,
      data_url: image.dataUrl,
    });
  }
  return out;
}
