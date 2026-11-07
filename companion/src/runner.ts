/**
 * Node step executor for the task loop (T38): wires the permitted step to the confined tools
 * (T35 files, T36 web; T37 recipe stays disabled) through the local journal. Every step is
 * journaled as authorized and then intent before anything happens; a step whose permit has
 * run out by the time it would start is not run. Receipts keep metadata only; extracted text
 * goes back to the loop for the next model call and is never stored or sent as a receipt.
 */
import { textMatches } from '../../shared/agent/plan';
import { RECEIPT_LIMITS } from '../../shared/agent/receipts';
import { openWorkspace, type OpenWorkspace, type Workspace } from './fsguard';
import type { Journal } from './journal';
import type { ExecOutcome, StepExecution, StepExecutor } from './loop';
import { runFileStep, type FileHooks } from './tools/files';
import { readPublicPage, WebBudget, WebError, type WebDeps, defaultWebDeps } from './tools/web';

export interface RunnerOptions {
  journal: Journal;
  workspaces: Workspace[];
  web?: { enabled: boolean; deps?: WebDeps };
  now?: () => number;
  fileHooks?: FileHooks;
}

/** Read and web steps change nothing outside: a run that did not finish simply failed. */
const NO_EFFECT_TOOLS = new Set(['files.list', 'files.read_text', 'web.read_public']);

export function nodeStepExecutor(opts: RunnerOptions): StepExecutor {
  const now = opts.now ?? Date.now;
  const opened = new Map<string, OpenWorkspace>();
  const budgets = new Map<string, WebBudget>();
  const workspace = (id: string): OpenWorkspace | null => {
    const ws = opts.workspaces.find((w) => w.id === id);
    if (!ws) return null;
    let ow = opened.get(id);
    if (!ow) {
      ow = openWorkspace(ws);
      opened.set(id, ow);
    }
    return ow;
  };

  async function runWeb(step: StepExecution): Promise<ExecOutcome> {
    if (step.action.tool_id !== 'web.read_public') throw new Error('unreachable');
    const key = { taskId: step.taskId, stepId: step.stepId, attemptId: step.attemptId };
    const entry = opts.journal.authorize(key, step.actionHash, step.fence);
    if (entry.state === 'finished' && entry.receipt) return { state: 'succeeded', receipt: entry.receipt };
    if (entry.state !== 'authorized') {
      // Interrupted read: no effect outside, reported as not done and never repeated.
      const receipt = { tool: 'web.read_public', reconciliation: 'interrupted_no_effect' };
      if (entry.state === 'intent') opts.journal.unknown(key, receipt);
      return { state: 'failed', receipt };
    }
    if (!opts.web?.enabled) {
      const receipt = { tool: 'web.read_public', error: 'CAPABILITY_UNAVAILABLE' };
      opts.journal.unknown(key, receipt);
      return { state: 'failed', receipt };
    }
    opts.journal.intent(key, null);
    let budget = budgets.get(step.taskId);
    if (!budget) {
      budget = new WebBudget();
      budgets.set(step.taskId, budget);
    }
    try {
      const page = await readPublicPage(
        step.action.args.url,
        step.webOrigins,
        budget,
        opts.web.deps ?? defaultWebDeps,
      );
      const receipt = {
        ...page.receipt,
        title: [...page.receipt.title].slice(0, RECEIPT_LIMITS.titleChars).join(''),
        matches: textMatches(page.text, step.checks),
      };
      opts.journal.finish(key, receipt);
      return { state: 'succeeded', receipt, text: page.text };
    } catch (err) {
      const receipt = { tool: 'web.read_public', error: err instanceof WebError ? err.code : 'NETWORK' };
      opts.journal.unknown(key, receipt);
      return { state: 'failed', receipt };
    }
  }

  return {
    async run(step: StepExecution): Promise<ExecOutcome> {
      const tool = step.action.tool_id;
      if (now() >= step.permitExpiresAt)
        return { state: 'failed', receipt: { tool, error: 'PERMIT_EXPIRED' } };
      if (tool === 'web.read_public') return runWeb(step);
      if (tool === 'project.run_recipe')
        return { state: 'failed', receipt: { tool, error: 'CAPABILITY_UNAVAILABLE' } };
      const ow = workspace(step.action.args.workspace_id);
      if (!ow) return { state: 'failed', receipt: { tool, error: 'WORKSPACE_UNAVAILABLE' } };
      const r = runFileStep(
        opts.journal,
        ow,
        {
          taskId: step.taskId,
          stepId: step.stepId,
          attemptId: step.attemptId,
          fence: step.fence,
          actionHash: step.actionHash,
          toolId: tool,
          args: step.action.args,
          ...(step.content !== undefined ? { content: step.content } : {}),
        },
        opts.fileHooks,
      );
      if (r.state === 'finished') {
        const receipt: Record<string, unknown> = { ...r.receipt };
        if (tool === 'files.read_text') receipt.matches = textMatches(r.text ?? '', step.checks);
        return { state: 'succeeded', receipt, ...(r.text !== undefined ? { text: r.text } : {}) };
      }
      // A refused or interrupted read/list had no effect: failed. A write refused by the
      // guard before publishing, or proven not done by the journal, failed; a conflicting
      // file or an unclear write stays unknown (docs/04_TRD.md: conflict -> needs_input).
      const { error, reconciliation } = r.receipt;
      const writeRefused = typeof error === 'string' && error !== 'WRITE_CONFLICT' && error !== 'IO_ERROR';
      if (NO_EFFECT_TOOLS.has(tool) || reconciliation === 'not_done' || writeRefused)
        return { state: 'failed', receipt: r.receipt };
      return { state: 'unknown', receipt: r.receipt };
    },
  };
}
