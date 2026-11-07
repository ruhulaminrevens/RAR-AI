/** Journal row types without Node imports, shared with the Node-free loop and recovery (T39). */
export type JournalState = 'authorized' | 'intent' | 'finished' | 'unknown';

export interface JournalKey {
  taskId: string;
  stepId: string;
  attemptId: string;
}

export interface JournalEntry extends JournalKey {
  actionHash: string;
  fence: number;
  state: JournalState;
  relativeArtifactPath: string | null;
  receipt: Record<string, unknown> | null;
  /** The permitted action ({tool_id, args}); null for rows written before T39. */
  action: { tool_id: string; args: Record<string, unknown> } | null;
  acknowledgedAt: number | null;
  updatedAt: number;
}
