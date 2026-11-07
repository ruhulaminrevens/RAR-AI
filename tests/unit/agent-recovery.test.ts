/**
 * T39 — restart recovery on the real Node pieces: node:sqlite journal (with the T39 columns
 * and the upgrade of an older journal), the T35 file tools crashed with HookAbort at each
 * boundary, and nodeRecoverySource proving outcomes from the journal and the disk without
 * running anything again. The server side is in tests/integration/agent-recovery.test.ts.
 * Synthetic data only.
 */
import * as fs from 'node:fs';
import * as os from 'node:os';
import * as path from 'node:path';
import { DatabaseSync } from 'node:sqlite';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { DeviceApiError, type DeviceApi } from '../../companion/src/api';
import { Journal } from '../../companion/src/journal';
import type { StepExecution } from '../../companion/src/loop';
import { recoverPending } from '../../companion/src/recovery';
import { nodeRecoverySource, nodeStepExecutor } from '../../companion/src/runner';
import { HookAbort, type FileHooks } from '../../companion/src/tools/files';
import { parseStoredChecks } from '../../shared/agent/plan';
import { parseModelProposal } from '../../shared/agent/proposal';
import { parseReceipt, type StepOutcome } from '../../shared/agent/receipts';

const TASK = '0a0a0a0a-0a0a-4a0a-8a0a-0a0a0a0a0a0a';
const STEP = '0b0b0b0b-0b0b-4b0b-8b0b-000000000001';
const REPORT = 'সারাংশ: synthetic';
const CSV = 'পণ্য,টাকা\nমোট,১২০\n';

let base: string;
let root: string;
let journalFile: string;
let journal: Journal;
let clock: number;
let n = 0;

beforeEach(() => {
  base = fs.mkdtempSync(path.join(os.tmpdir(), 'rar-ai-recovery-'));
  root = path.join(base, 'workspace');
  fs.mkdirSync(path.join(root, 'বিক্রি'), { recursive: true });
  fs.mkdirSync(path.join(root, 'রিপোর্ট'));
  fs.writeFileSync(path.join(root, 'বিক্রি', 'অক্টোবর.csv'), CSV);
  journalFile = path.join(base, 'journal', 'journal.db');
  journal = new Journal(journalFile);
  clock = Date.UTC(2026, 10, 7, 8);
});

afterEach(() => {
  journal.close();
  fs.rmSync(base, { recursive: true, force: true });
});

const WS = () => [{ id: 'ws-accounts', label: 'হিসাব', root }];
const out = () => path.join(root, 'রিপোর্ট', 'সারাংশ.txt');

async function step(raw: {
  tool_id: string;
  args: Record<string, unknown>;
  checks?: unknown[];
}): Promise<StepExecution> {
  const p = await parseModelProposal(JSON.stringify({ kind: 'plan', steps: [raw] }));
  if (!p.ok || p.value.kind !== 'plan' || !p.value.steps[0]) throw new Error('bad plan');
  const s = p.value.steps[0];
  n += 1;
  return {
    taskId: TASK,
    stepId: STEP,
    attemptId: `0e0e0e0e-0e0e-4e0e-8e0e-${String(n).padStart(12, '0')}`,
    fence: 1,
    actionHash: 'f'.repeat(64),
    action: s.action,
    checks: parseStoredChecks(raw.checks ?? [{ type: 'tool_succeeded' }], s.action.tool_id) ?? [],
    ...(s.content !== undefined ? { content: s.content } : {}),
    webOrigins: [],
    permitExpiresAt: clock + 60_000,
  };
}
const WRITE = {
  tool_id: 'files.write_new',
  args: { workspace_id: 'ws-accounts', path: 'রিপোর্ট/সারাংশ.txt', content: REPORT },
};
const READ = {
  tool_id: 'files.read_text',
  args: { workspace_id: 'ws-accounts', path: 'বিক্রি/অক্টোবর.csv' },
};

/** Runs one step and "kills the process" at the given hook. */
async function crash(s: StepExecution, hook: keyof FileHooks) {
  const ex = nodeStepExecutor({
    journal,
    workspaces: WS(),
    now: () => clock,
    fileHooks: {
      [hook]: () => {
        throw new HookAbort('crash');
      },
    },
  });
  await expect(ex.run(s)).rejects.toThrow(HookAbort);
}

const source = () => nodeRecoverySource({ journal, workspaces: WS() });
const only = () => {
  const p = journal.unacknowledged();
  expect(p).toHaveLength(1);
  return p[0] as NonNullable<(typeof p)[number]>;
};
const valid = (s: StepExecution, state: StepOutcome, receipt: Record<string, unknown>) =>
  parseReceipt(s.action, s.checks, state, receipt).ok;

describe('journal (T39 columns)', () => {
  it('records the permitted action (content hash, never content) and acknowledgements', async () => {
    const s = await step(WRITE);
    journal.authorize(s, s.actionHash, 1, { tool_id: s.action.tool_id, args: s.action.args });
    const e = only();
    expect(e.action).toEqual({ tool_id: 'files.write_new', args: s.action.args });
    expect(JSON.stringify(e)).not.toContain(REPORT);
    journal.acknowledge(s);
    expect(journal.unacknowledged()).toEqual([]);
    expect(journal.get(s)?.acknowledgedAt).not.toBeNull();
  });

  it('upgrades a journal created before T39 and keeps its rows', () => {
    journal.close();
    const old = path.join(base, 'old', 'journal.db');
    fs.mkdirSync(path.dirname(old));
    const db = new DatabaseSync(old);
    db.exec(`CREATE TABLE step_journal (task_id TEXT NOT NULL, step_id TEXT NOT NULL, attempt_id TEXT NOT NULL,
      action_hash TEXT NOT NULL, fence INTEGER NOT NULL, state TEXT NOT NULL, relative_artifact_path TEXT,
      receipt_json TEXT, updated_at INTEGER NOT NULL, PRIMARY KEY (task_id, step_id, attempt_id));
      INSERT INTO step_journal VALUES ('t', 's', 'a', '${'f'.repeat(64)}', 1, 'intent', NULL, NULL, 1);`);
    db.close();
    journal = new Journal(old);
    const e = journal.unacknowledged()[0];
    expect(e).toMatchObject({ taskId: 't', state: 'intent', action: null, acknowledgedAt: null });
    // Without a recorded action nothing can be proven: left for the owner, never guessed.
    expect(source().reconcile(e as NonNullable<typeof e>)).toBeNull();
  });
});

describe('proofs after a crash (nothing runs again)', () => {
  it('permit journaled, process died before intent: not started, nothing written', async () => {
    const s = await step(WRITE);
    journal.authorize(s, s.actionHash, 1, { tool_id: s.action.tool_id, args: s.action.args });
    const r = source().reconcile(only());
    expect(r).toEqual({
      state: 'failed',
      receipt: { tool: 'files.write_new', reconciliation: 'not_started' },
    });
    expect(fs.existsSync(out())).toBe(false);
  });

  it('died after intent: not done; died after the temp write: not done and the temp file is removed', async () => {
    const s = await step(WRITE);
    await crash(s, 'afterIntent');
    expect(source().reconcile(only())).toEqual({
      state: 'failed',
      receipt: { tool: 'files.write_new', reconciliation: 'not_done' },
    });
    const s2 = await step(WRITE);
    await crash(s2, 'afterTempWrite');
    const e = journal.unacknowledged().find((x) => x.attemptId === s2.attemptId);
    expect(source().reconcile(e as NonNullable<typeof e>)?.state).toBe('failed');
    expect(fs.readdirSync(path.join(root, 'রিপোর্ট'))).toEqual([]);
  });

  it('died after publishing: the exact file reconciles as done, written once', async () => {
    const s = await step(WRITE);
    await crash(s, 'afterPublish');
    const before = fs.statSync(out()).mtimeMs;
    const r = source().reconcile(only());
    expect(r?.state).toBe('succeeded');
    expect(r?.receipt).toMatchObject({ reconciled: true });
    expect(valid(s, 'succeeded', r?.receipt ?? {})).toBe(true);
    expect(fs.readFileSync(out(), 'utf8')).toBe(REPORT);
    expect(fs.statSync(out()).mtimeMs).toBe(before);
  });

  it('a different file at the path after a crash is unknown and never overwritten', async () => {
    const s = await step(WRITE);
    await crash(s, 'afterIntent');
    fs.writeFileSync(out(), 'অন্য কেউ লিখেছে');
    const r = source().reconcile(only());
    expect(r).toEqual({ state: 'unknown', receipt: { tool: 'files.write_new', reconciliation: 'conflict' } });
    expect(fs.readFileSync(out(), 'utf8')).toBe('অন্য কেউ লিখেছে');
  });

  it('finished but unacknowledged: a write resends its receipt; a read whose result was lost is failed', async () => {
    const s = await step(WRITE);
    const ex = nodeStepExecutor({ journal, workspaces: WS(), now: () => clock });
    expect((await ex.run(s)).state).toBe('succeeded');
    const r = await step(READ);
    expect((await ex.run(r)).state).toBe('succeeded');
    const src = source();
    const [ew, er] = journal.unacknowledged();
    const w = src.reconcile(ew as NonNullable<typeof ew>);
    expect(w?.state).toBe('succeeded');
    expect(valid(s, 'succeeded', w?.receipt ?? {})).toBe(true);
    expect(src.reconcile(er as NonNullable<typeof er>)).toEqual({
      state: 'failed',
      receipt: { tool: 'files.read_text', reconciliation: 'result_lost' },
    });
  });

  it('an interrupted read had no effect and is not read again', async () => {
    const s = await step(READ);
    await crash(s, 'afterIntent');
    expect(source().reconcile(only())).toEqual({
      state: 'failed',
      receipt: { tool: 'files.read_text', reconciliation: 'interrupted_no_effect' },
    });
  });
});

describe('recoverPending', () => {
  const api = (result: DeviceApi['result']): DeviceApi => ({
    claim: async () => null,
    renew: async () => {
      throw new Error('unused');
    },
    model: async () => {
      throw new Error('unused');
    },
    plan: async () => {
      throw new Error('unused');
    },
    authorize: async () => {
      throw new Error('unused');
    },
    result,
    finalize: async () => {
      throw new Error('unused');
    },
  });

  it('acknowledges a recorded or definitively refused attempt, keeps one on a network error', async () => {
    const a = await step(WRITE);
    await crash(a, 'afterPublish');
    const b = await step(READ);
    await crash(b, 'afterIntent');
    const sent: unknown[] = [];
    let calls = 0;
    const res = await recoverPending(
      source(),
      api(async (_t, _s, body) => {
        sent.push(body);
        calls += 1;
        if (calls === 1)
          return {
            attempt_id: body.attempt_id,
            state: body.state,
            checks: [],
            reconciliation_required: false,
            reconciled: true,
          };
        throw new TypeError('fetch failed');
      }),
    );
    expect(res.items.map((i) => i.outcome)).toEqual(['reconciled', 'kept']);
    expect(sent[0]).toMatchObject({ fence: 1, state: 'succeeded', receipt: { reconciled: true } });
    expect(journal.unacknowledged().map((e) => e.attemptId)).toEqual([b.attemptId]);
    const again = await recoverPending(
      source(),
      api(async () => {
        throw new DeviceApiError('STALE_FENCE', 409);
      }),
    );
    expect(again.items).toEqual([expect.objectContaining({ outcome: 'refused', code: 'STALE_FENCE' })]);
    expect(journal.unacknowledged()).toEqual([]);
    expect(fs.readFileSync(out(), 'utf8')).toBe(REPORT); // still exactly one write
  });

  it('a not-started attempt whose report failed to send is still reported failed next time', async () => {
    const s = await step(WRITE);
    journal.authorize(s, s.actionHash, 1, { tool_id: s.action.tool_id, args: s.action.args });
    await recoverPending(
      source(),
      api(async () => {
        throw new TypeError('fetch failed');
      }),
    );
    expect(only().state).toBe('unknown'); // closed locally, not yet acknowledged
    const sent: { state: string }[] = [];
    await recoverPending(
      source(),
      api(async (_t, _s, body) => {
        sent.push(body);
        return { attempt_id: body.attempt_id, state: body.state, checks: [], reconciliation_required: false };
      }),
    );
    expect(sent).toEqual([
      expect.objectContaining({
        state: 'failed',
        receipt: { tool: 'files.write_new', reconciliation: 'not_started' },
      }),
    ]);
  });

  it('stops at a revoked device and keeps the rest', async () => {
    const a = await step(READ);
    await crash(a, 'afterIntent');
    const res = await recoverPending(
      source(),
      api(async () => {
        throw new DeviceApiError('DEVICE_REVOKED', 401);
      }),
    );
    expect(res).toMatchObject({ revoked: true, items: [{ outcome: 'kept', code: 'DEVICE_REVOKED' }] });
    expect(journal.unacknowledged()).toHaveLength(1);
  });
});
