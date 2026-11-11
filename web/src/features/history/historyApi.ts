import type { ConversationPage, ConversationSummary } from '../../../../shared/contracts/conversations';
import { apiJson, apiSend } from '../../lib/api';

export function listConversations(query: string, cursor: string | null): Promise<ConversationPage> {
  const params = new URLSearchParams({ limit: '30' });
  if (query) params.set('query', query);
  if (cursor) params.set('cursor', cursor);
  return apiJson<ConversationPage>(`/api/v1/conversations?${params.toString()}`);
}

export const renameConversation = (id: string, title: string, expectedRevision: number) =>
  apiSend<ConversationSummary>(`/api/v1/conversations/${encodeURIComponent(id)}`, 'PATCH', {
    title,
    expected_revision: expectedRevision,
  });

export const deleteConversation = (id: string, expectedRevision: number) =>
  apiSend<{ deleted: true }>(`/api/v1/conversations/${encodeURIComponent(id)}`, 'DELETE', {
    expected_revision: expectedRevision,
  });

/** Window event that asks list views (sidebar recents) to refetch after a local change. */
export const CONVERSATIONS_CHANGED = 'rar:conversations-changed';

export function notifyConversationsChanged(): void {
  window.dispatchEvent(new Event(CONVERSATIONS_CHANGED));
}

/** T125: a rename made outside the chat page (sidebar menu); the open chat page updates its title. */
export const CONVERSATION_RENAMED = 'rar:conversation-renamed';

export function notifyConversationRenamed(summary: ConversationSummary): void {
  window.dispatchEvent(new CustomEvent<ConversationSummary>(CONVERSATION_RENAMED, { detail: summary }));
}
