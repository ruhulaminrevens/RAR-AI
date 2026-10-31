import type { Locale, Theme } from './settings';
import type { ProviderId } from './conversations';

/**
 * Versioned backup document (docs/04_TRD.md GET /export, POST /import).
 * Version 2 (T77) adds saved memory; version 1 files stay importable.
 */
export const BACKUP_SCHEMA_VERSION = 2;
export const BACKUP_SCHEMA_VERSIONS = [1, 2] as const;

/** Saved memory in a backup: text only (no IDs, revisions or the on/off switch). */
export interface BackupMemories {
  profile: string | null;
  notes: string[];
}

export type BackupTurnStatus = 'completed' | 'failed' | 'interrupted';

export interface BackupTurn {
  input_text: string;
  output_text: string;
  model_id: string;
  provider_id: ProviderId;
  status: BackupTurnStatus;
  created_at: number;
}

export interface BackupConversation {
  title: string;
  created_at: number;
  turns: BackupTurn[];
}

/** Export file. Contains readable chats; excludes identity, security and usage metadata. */
export interface BackupDocument {
  schema_version: 2;
  exported_at: number;
  settings: { theme: Theme; locale: Locale };
  conversations: BackupConversation[];
  memories: BackupMemories;
  /** Active (generating) turns are never exported; this says how many were left out. */
  omitted_active_count: number;
}
