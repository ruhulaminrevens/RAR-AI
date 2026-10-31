import { useCallback, useRef, useState } from 'react';
import type { TextAttachmentInput } from '../../../../shared/contracts/conversations';
import { LIMITS } from '../../../../shared/limits';
import { allocate } from './budget';
import { extractFile, sanitizeName, sha256Hex, type ExtractError } from './extract';

export interface AttachmentDraft {
  id: string;
  name: string;
  bytes: number;
  status: 'extracting' | 'ready' | 'error';
  mime?: string;
  sha256?: string;
  /** Extracted text (bounded); never the raw file. */
  text?: string;
  fullChars?: number;
  truncatedAtExtraction?: boolean;
  error?: ExtractError;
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

  const add = useCallback((files: FileList | File[]) => {
    const list = Array.from(files);
    const room = LIMITS.attachmentsPerTurn - draftsRef.current.length;
    setLimitHit(list.length > room);
    const accepted = list.slice(0, Math.max(0, room)).map((file) => ({
      file,
      draft: {
        id: crypto.randomUUID(),
        name: sanitizeName(file.name),
        bytes: file.size,
        status: 'extracting' as const,
      } satisfies AttachmentDraft,
    }));
    if (accepted.length === 0) return;
    draftsRef.current = [...draftsRef.current, ...accepted.map((a) => a.draft)];
    setDrafts(draftsRef.current);
    for (const { file, draft } of accepted) {
      live.current.add(draft.id);
      void (async () => {
        const result = await extractFile(file);
        let patch: Partial<AttachmentDraft>;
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
        if (!live.current.has(draft.id)) return; // removed while extracting
        setDrafts((now) => now.map((d) => (d.id === draft.id ? { ...d, ...patch } : d)));
      })();
    }
  }, []);

  const remove = useCallback((id: string) => {
    live.current.delete(id);
    setLimitHit(false);
    setDrafts((current) => current.filter((d) => d.id !== id));
  }, []);

  const clear = useCallback(() => {
    live.current.clear();
    setLimitHit(false);
    setDrafts([]);
  }, []);

  /** Restores chips (e.g. after a send that was refused before acceptance). */
  const restore = useCallback((list: AttachmentDraft[]) => {
    for (const d of list) live.current.add(d.id);
    setDrafts(list);
  }, []);

  return { drafts, add, remove, clear, restore, limitHit, dismissLimit: () => setLimitHit(false) };
}

/** How each ready draft fits the budget for the current prompt length. */
export function planAttachments(promptChars: number, drafts: AttachmentDraft[]): PlannedAttachment[] {
  const ready = drafts.filter((d) => d.status === 'ready');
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

/** The attachments[] payload for POST /turns (only extracted text, budget applied). */
export function buildPayload(promptChars: number, drafts: AttachmentDraft[]): TextAttachmentInput[] {
  const ready = drafts.filter((d) => d.status === 'ready');
  const alloc = allocate(
    promptChars,
    ready.map((d) => d.text ?? ''),
  );
  const out: TextAttachmentInput[] = [];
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
  return out;
}
