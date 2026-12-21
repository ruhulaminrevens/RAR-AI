import type { MemoryListDto, MemoryNoteDto, MemoryProfileResult } from '../../../../shared/contracts/memory';
import { apiFetch, apiJson, apiSend, readEnvelope } from '../../lib/api';

export const getMemories = () => apiJson<MemoryListDto>('/api/v1/memories');

export interface SaveReceipt {
  id: string;
  revision: number;
  created: boolean;
}

// The Worker returns 201 only for an insert. A 200 replay must never enable Undo.
export async function createNote(id: string, text: string): Promise<SaveReceipt> {
  const res = await apiFetch('/api/v1/memories', { method: 'POST', body: JSON.stringify({ id, text }) });
  const note = await readEnvelope<MemoryNoteDto>(res);
  if (note.id !== id || !Number.isSafeInteger(note.revision) || note.revision < 0)
    throw new Error('Invalid memory receipt');
  return { id, revision: note.revision, created: res.status === 201 };
}

export const updateNote = (id: string, text: string, expectedRevision: number) =>
  apiSend<MemoryNoteDto>(`/api/v1/memories/${encodeURIComponent(id)}`, 'PATCH', {
    text,
    expected_revision: expectedRevision,
  });

export const deleteNote = (id: string, expectedRevision: number) =>
  apiSend<{ deleted: true }>(`/api/v1/memories/${encodeURIComponent(id)}`, 'DELETE', {
    expected_revision: expectedRevision,
  });

export const putProfile = (text: string, expectedRevision: number) =>
  apiSend<MemoryProfileResult>('/api/v1/memories/profile', 'PUT', {
    text,
    expected_revision: expectedRevision,
  });
