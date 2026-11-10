import type { DatabaseSync } from 'node:sqlite';

export interface Column {
  name: string;
  type: string;
}
export interface ColumnStats {
  nulls: number;
  bytes: number;
  chars?: number;
  bengali_rows?: number;
  int_sum?: number;
}
export interface TableFingerprint {
  rows: number;
  sha256?: string;
  columns: Record<string, ColumnStats>;
}
export interface SchemaRow {
  type: string;
  name: string;
  tbl_name?: string;
  sql: string | null;
}
export interface Fingerprint {
  schema: SchemaRow[];
  tables: Record<string, TableFingerprint>;
}
export const SKIP_TABLE: RegExp;
export const SCHEMA_SQL: string;
export function columnsOf(db: DatabaseSync, table: string): Column[];
export function fingerprintSql(table: string, columns: Column[]): string;
export function readFingerprintRow(columns: Column[], row: Record<string, unknown>): TableFingerprint;
export function compareFingerprints(
  expected: Fingerprint,
  actual: Fingerprint,
  labels?: [string, string],
): string[];
export function summarize(fp: Fingerprint): {
  tables: number;
  rows: number;
  text_chars: number;
  bengali_cells: number;
};
export function restoreToSqlite(
  sqlText: string,
  file: string,
): Promise<{ db: DatabaseSync; fkViolations: number }>;
export function fingerprintSqlite(db: DatabaseSync): Fingerprint;
export interface Batch {
  items: { kind: 'schema' | 'agg' | 'rows'; table?: string; columns?: string[]; sql: string }[];
  sql: string;
}
export function rowsSql(table: string, columns: Column[]): string;
export function hashRows(rows: { r?: unknown }[]): string;
export function fingerprintBatches(columnsByTable: Record<string, Column[]>, maxChars?: number): Batch[];
export function readFingerprintBatches(
  columnsByTable: Record<string, Column[]>,
  batches: Batch[],
  resultsPerBatch: { results: Record<string, unknown>[] }[][],
): Fingerprint;
export function appliedMigrations(db: DatabaseSync): string[];
export const D1_STATEMENT_LIMIT: number;
export const AGG_COLUMN_CHUNK: number;
export function d1ImportSql(
  db: DatabaseSync,
  opts?: { maxStatementBytes?: number; chunkBytes?: number },
): { sql: string; statements: number; splitRows: number; longestStatementBytes: number };
export function compareMigrations(
  applied: string[],
  repository: string[],
): {
  applied: number;
  repository: number;
  last_applied: string | null;
  matches_repository: boolean;
  pending: string[];
  compatible: boolean;
};
