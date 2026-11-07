/**
 * Local step journal (T35; docs/04_TRD.md "Durable execution": SQLite through the built-in
 * node:sqlite binding verified on the owner's PC in T28). One row per (task, step, attempt):
 * authorized -> intent -> finished | unknown. A step is executed only after its intent is
 * durable, so after a crash the companion knows exactly which actions may have happened and
 * reconciles them instead of running them again. No provider key, device token or full
 * file content is ever stored here (receipts hold metadata and hashes only).
 */
import * as fs from 'node:fs';
import * as path from 'node:path';
import { DatabaseSync } from 'node:sqlite';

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
  updatedAt: number;
}

interface Row {
  task_id: string;
  step_id: string;
  attempt_id: string;
  action_hash: string;
  fence: number;
  state: JournalState;
  relative_artifact_path: string | null;
  receipt_json: string | null;
  updated_at: number;
}

const toEntry = (r: Row): JournalEntry => ({
  taskId: r.task_id,
  stepId: r.step_id,
  attemptId: r.attempt_id,
  actionHash: r.action_hash,
  fence: r.fence,
  state: r.state,
  relativeArtifactPath: r.relative_artifact_path,
  receipt: r.receipt_json === null ? null : (JSON.parse(r.receipt_json) as Record<string, unknown>),
  updatedAt: r.updated_at,
});

export class Journal {
  private readonly db: DatabaseSync;
  private readonly now: () => number;

  /** `file` lives in the companion's private data folder (owner-only ACL is set by the installer, T44). */
  constructor(file: string, now: () => number = Date.now) {
    if (file !== ':memory:') fs.mkdirSync(path.dirname(file), { recursive: true, mode: 0o700 });
    this.db = new DatabaseSync(file);
    this.now = now;
    this.db.exec(`
      PRAGMA journal_mode = WAL;
      PRAGMA synchronous = FULL;
      CREATE TABLE IF NOT EXISTS step_journal (
        task_id TEXT NOT NULL,
        step_id TEXT NOT NULL,
        attempt_id TEXT NOT NULL,
        action_hash TEXT NOT NULL CHECK (length(action_hash) = 64),
        fence INTEGER NOT NULL CHECK (fence >= 1),
        state TEXT NOT NULL CHECK (state IN ('authorized', 'intent', 'finished', 'unknown')),
        relative_artifact_path TEXT,
        receipt_json TEXT CHECK (receipt_json IS NULL OR json_valid(receipt_json)),
        updated_at INTEGER NOT NULL CHECK (updated_at >= 0),
        PRIMARY KEY (task_id, step_id, attempt_id)
      );`);
  }

  get(k: JournalKey): JournalEntry | null {
    const r = this.db
      .prepare('SELECT * FROM step_journal WHERE task_id = ? AND step_id = ? AND attempt_id = ?')
      .get(k.taskId, k.stepId, k.attemptId) as Row | undefined;
    return r ? toEntry(r) : null;
  }

  /** Records the server permit before anything happens locally; repeats are no-ops. */
  authorize(k: JournalKey, actionHash: string, fence: number): JournalEntry {
    this.db
      .prepare(
        `INSERT INTO step_journal (task_id, step_id, attempt_id, action_hash, fence, state, updated_at)
         VALUES (?, ?, ?, ?, ?, 'authorized', ?) ON CONFLICT DO NOTHING`,
      )
      .run(k.taskId, k.stepId, k.attemptId, actionHash, fence, this.now());
    const e = this.get(k);
    if (!e || e.actionHash !== actionHash || e.fence !== fence)
      throw new Error('journal: attempt reused for another action');
    return e;
  }

  private move(
    k: JournalKey,
    from: JournalState[],
    to: JournalState,
    extra: { path?: string | null; receipt?: object | null },
  ): void {
    const res = this.db
      .prepare(
        `UPDATE step_journal SET state = ?, updated_at = ?,
                relative_artifact_path = COALESCE(?, relative_artifact_path),
                receipt_json = COALESCE(?, receipt_json)
          WHERE task_id = ? AND step_id = ? AND attempt_id = ? AND state IN (${from.map(() => '?').join(', ')})`,
      )
      .run(
        to,
        this.now(),
        extra.path ?? null,
        extra.receipt ? JSON.stringify(extra.receipt) : null,
        k.taskId,
        k.stepId,
        k.attemptId,
        ...from,
      );
    if (Number(res.changes) !== 1) throw new Error(`journal: cannot move to ${to}`);
  }

  /** Durable intent: from here on, a crash means "may have happened". */
  intent(k: JournalKey, relativeArtifactPath: string | null): void {
    this.move(k, ['authorized'], 'intent', { path: relativeArtifactPath });
  }

  finish(k: JournalKey, receipt: object): void {
    this.move(k, ['intent'], 'finished', { receipt });
  }

  unknown(k: JournalKey, receipt: object): void {
    this.move(k, ['authorized', 'intent'], 'unknown', { receipt });
  }

  /** Entries a restart must reconcile before any new work. */
  unfinished(): JournalEntry[] {
    return (
      this.db
        .prepare("SELECT * FROM step_journal WHERE state IN ('authorized', 'intent') ORDER BY updated_at")
        .all() as unknown as Row[]
    ).map(toEntry);
  }

  close(): void {
    this.db.close();
  }
}
