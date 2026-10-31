import type { Locale, Theme } from './settings';
import type { ProviderId } from './conversations';

/**
 * Versioned backup document (docs/04_TRD.md GET /export, POST /import).
 * Version 2 adds saved memory (T77) and text attachments on turns (T80);
 * version 1 files stay importable.
 */
export const BACKUP_SCHEMA_VERSION = 2;
export const BACKUP_SCHEMA_VERSIONS = [1, 2] as const;

/** Saved memory in a backup: text only (no IDs, revisions or the on/off switch). */
export interface BackupMemories {
  profile: string | null;
  notes: string[];
}

export type BackupTurnStatus = 'completed' | 'failed' | 'interrupted';

/** Extracted document text kept with a turn (no raw file bytes ever). */
export interface BackupTextAttachment {
  kind: 'text';
  name: string;
  mime: string;
  bytes: number;
  sha256: string;
  chars: number;
  text: string;
}

/** An image is never stored, so a backup carries only its metadata (R30). */
export interface BackupImageAttachment {
  kind: 'image';
  name: string;
  mime: 'image/jpeg';
  bytes: number;
  sha256: string;
}

export type BackupAttachment = BackupTextAttachment | BackupImageAttachment;

export interface BackupTurn {
  input_text: string;
  output_text: string;
  model_id: string;
  provider_id: ProviderId;
  status: BackupTurnStatus;
  created_at: number;
  /** Version 2 only; omitted when the turn has none. */
  attachments?: BackupAttachment[];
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
