import type { MemoryListDto, MemoryNoteDto, MemoryProfileResult } from '../../../../shared/contracts/memory';
import { apiJson, apiSend } from '../../lib/api';

export const getMemories = () => apiJson<MemoryListDto>('/api/v1/memories');

export const createNote = (id: string, text: string) =>
  apiSend<MemoryNoteDto>('/api/v1/memories', 'POST', { id, text });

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
