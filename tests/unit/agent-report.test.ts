/**
 * T40 — report v1 builder (shared/agent/report.ts) as a pure function: outcome rules, check
 * results from stored receipts, superseded plans, open attempts and the size reserve.
 * Synthetic data only.
 */
import { describe, expect, it } from 'vitest';
import { buildTaskReport, type ReportInput } from '../../shared/agent/report';
import { REPORT_RESERVE_BYTES } from '../../shared/agent/receipts';
import { parseToolAction } from '../../shared/agent/tools';

const H = 'c'.repeat(64);
const list = (id: string, rev: number, ordinal = 1) => ({
  id,
  plan_revision: rev,
  ordinal,
  tool_id: 'files.list',
  args_json: JSON.stringify({ workspace_id: 'ws', path: 'বিক্রি' }),
  checks_json: JSON.stringify([{ type: 'min_entries', value: 1 }]),
  status: 'proposed',
  error_code: null,
});
const listed = (n: number) =>
  JSON.stringify({
    tool: 'files.list',
    workspace_id: 'ws',
    path: 'বিক্রি',
    entries: Array.from({ length: n }, (_, i) => ({ name: `f${i}`, kind: 'file', bytes: 1 })),
    truncated: false,
  });

function input(over: Partial<ReportInput> = {}): ReportInput {
  return {
    task: {
      id: 't',
      plan_revision: 2,
      model_attempts: 3,
      tool_attempts: 2,
      active_ms: 1234,
      started_at: 10,
      reconciliation_required: 0,
    },
    device: { id: 'd', name: 'PC' },
    steps: [list('old', 1), list('never', 1, 2), list('new', 2)],
    attempts: [
      { id: 'a1', step_id: 'old', state: 'failed', receipt_json: '{"error":"DENIED","tool":"files.list"}' },
      { id: 'a2', step_id: 'new', state: 'succeeded', receipt_json: listed(2) },
    ],
    cancelled: false,
    stoppedEarly: null,
    modelSummary: null,
    finishedAt: 99,
    ...over,
  };
}

describe('buildTaskReport', () => {
  it('judges the current plan; an earlier failed plan stays in the report but is not mandatory', () => {
    const { report, taskStatus } = buildTaskReport(input());
    expect(taskStatus).toBe('completed');
    expect(report.checks.map((c) => [c.step_id, c.result, c.mandatory])).toEqual([
      ['old', 'failed', false],
      ['new', 'passed', true],
    ]);
    expect(report.errors).toEqual([{ step_id: 'old', code: 'STEP_FAILED' }]);
    expect(report.usage_estimate).toMatchObject({ model_calls: 3, tool_attempts: 2, active_ms: 1234 });
  });

  it('a check that fails on the stored receipt (no entries) is not passed', () => {
    const { report, taskStatus, errorCode } = buildTaskReport(
      input({ attempts: [{ id: 'a2', step_id: 'new', state: 'succeeded', receipt_json: listed(0) }] }),
    );
    expect(report.checks.at(-1)?.result).toBe('failed');
    expect([taskStatus, errorCode, report.outcome]).toEqual(['failed', 'CHECKS_FAILED', 'failed']);
  });

  it('an open or unknown attempt makes the outcome unknown; a step never run is an error', () => {
    const r = buildTaskReport(
      input({
        steps: [list('new', 2), list('next', 2, 2)],
        attempts: [{ id: 'a2', step_id: 'new', state: 'authorized', receipt_json: null }],
      }),
    );
    expect(r.report.outcome).toBe('unknown');
    expect(r.report.unknowns).toEqual([{ step_id: 'new', attempt_id: 'a2', reason: 'no_receipt' }]);
    expect(r.report.checks.map((c) => c.result)).toEqual(['unknown', 'unknown']);
    expect(r.report.errors).toEqual([{ step_id: 'next', code: 'NOT_RUN' }]);
  });

  it('a run that stopped early is partial even with every check passed; a cancel is cancelled', () => {
    expect(buildTaskReport(input({ stoppedEarly: 'BUDGET_EXHAUSTED' }))).toMatchObject({
      taskStatus: 'failed',
      errorCode: 'BUDGET_EXHAUSTED',
      report: { outcome: 'partial' },
    });
    expect(buildTaskReport(input({ cancelled: true }))).toMatchObject({
      taskStatus: 'cancelled',
      report: { outcome: 'cancelled' },
    });
  });

  it('labels the model summary and falls back to code; the report stays within its reserve', () => {
    expect(buildTaskReport(input({ modelSummary: 'হয়েছে' })).report).toMatchObject({
      summary: 'হয়েছে',
      summary_source: 'model',
    });
    const det = buildTaskReport(input()).report;
    expect(det.summary_source).toBe('deterministic');
    expect(det.summary).toContain('Checks passed: 1 of 2.');
    // Twelve web reads with the longest URLs and titles plus a long summary still fit.
    const long = `https://example.org/${'a'.repeat(2048 - 20)}`;
    expect(long.length).toBe(2048);
    const steps = Array.from({ length: 12 }, (_, i) => ({
      ...list(`w${i}`, 2, i + 1),
      tool_id: 'web.read_public',
      args_json: JSON.stringify({ url: long }),
      checks_json: JSON.stringify([{ type: 'tool_succeeded' }]),
    }));
    const attempts = steps.map((s, i) => ({
      id: `a${i}`,
      step_id: s.id,
      state: 'succeeded',
      receipt_json: JSON.stringify({
        final_url: long,
        retrieved_at: '2026-11-07T00:00:00.000Z',
        title: 'শ'.repeat(200),
        sha256: H,
      }),
    }));
    const big = buildTaskReport(input({ steps, attempts, modelSummary: 'অ'.repeat(4000) })).report;
    expect(new TextEncoder().encode(JSON.stringify(big)).byteLength).toBeLessThanOrEqual(
      REPORT_RESERVE_BYTES,
    );
    expect(big.sources).toHaveLength(12);
    // The model text goes first: the code-written summary replaces it.
    expect(big.summary.startsWith('Outcome: ')).toBe(true);
  });

  it('a URL that only grows past 2,048 characters when normalized is refused', () => {
    expect(parseToolAction('web.read_public', { url: `https://example.org/${'ক'.repeat(300)}` }).ok).toBe(
      false,
    );
    expect(parseToolAction('web.read_public', { url: `https://example.org/${'ক'.repeat(100)}` }).ok).toBe(
      true,
    );
  });
});
