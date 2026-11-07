/**
 * Strict plan schema v1 (T34; docs/04_TRD.md ADR06, "Durable execution, reporting"): a plan
 * is 1..12 linear steps, each a registry tool action plus deterministic checks from a fixed
 * assertion registry. Checks are data, never code; the report (T40) evaluates them against
 * the companion's receipts.
 */
import { AGENT_LIMITS, type AgentToolId } from '../limits';
import type { ProposedStep } from './proposal';
import type { ToolAction } from './tools';

export type Check =
  | { type: 'tool_succeeded' }
  | { type: 'min_entries'; value: number }
  | { type: 'text_contains'; value: string }
  | { type: 'file_created' }
  | { type: 'exit_code'; value: number };

export const MAX_CHECKS_PER_STEP = 5;

const APPLIES: Record<Check['type'], readonly AgentToolId[] | 'any'> = {
  tool_succeeded: 'any',
  min_entries: ['files.list'],
  text_contains: ['files.read_text', 'web.read_public'],
  file_created: ['files.write_new'],
  exit_code: ['project.run_recipe'],
};

const isObject = (v: unknown): v is Record<string, unknown> =>
  typeof v === 'object' && v !== null && !Array.isArray(v);

function parseCheck(raw: unknown, tool: AgentToolId): Check | null {
  if (!isObject(raw) || typeof raw.type !== 'string' || !(raw.type in APPLIES)) return null;
  const type = raw.type as Check['type'];
  const applies = APPLIES[type];
  if (applies !== 'any' && !applies.includes(tool)) return null;
  const keys = Object.keys(raw);
  switch (type) {
    case 'tool_succeeded':
    case 'file_created':
      return keys.length === 1 ? { type } : null;
    case 'min_entries': {
      const v = raw.value;
      return keys.length === 2 && typeof v === 'number' && Number.isSafeInteger(v) && v >= 0 && v <= 200
        ? { type, value: v }
        : null;
    }
    case 'exit_code': {
      const v = raw.value;
      return keys.length === 2 && typeof v === 'number' && Number.isSafeInteger(v) && v >= 0 && v <= 255
        ? { type, value: v }
        : null;
    }
    case 'text_contains': {
      const v = raw.value;
      if (keys.length !== 2 || typeof v !== 'string') return null;
      const text = v.normalize('NFC').trim();
      return text !== '' && [...text].length <= 200 ? { type, value: text } : null;
    }
  }
}

export interface PlanStep {
  ordinal: number;
  action: ToolAction;
  checks: Check[];
}

/**
 * Validates proposed steps into plan steps. Missing checks default to [tool_succeeded];
 * duplicate check types, checks for another tool and more than 5 checks are refused.
 */
export function parsePlanSteps(steps: ProposedStep[]): { ok: true; steps: PlanStep[] } | { ok: false } {
  if (steps.length < 1 || steps.length > AGENT_LIMITS.maxStepsPerPlan) return { ok: false };
  const out: PlanStep[] = [];
  for (const [i, step] of steps.entries()) {
    const rawChecks = step.checks.length === 0 ? [{ type: 'tool_succeeded' }] : step.checks;
    if (rawChecks.length > MAX_CHECKS_PER_STEP) return { ok: false };
    const checks: Check[] = [];
    for (const raw of rawChecks) {
      const c = parseCheck(raw, step.action.tool_id);
      if (!c || checks.some((x) => x.type === c.type)) return { ok: false };
      checks.push(c);
    }
    out.push({ ordinal: i + 1, action: step.action, checks });
  }
  return { ok: true, steps: out };
}
