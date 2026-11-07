/**
 * Normalized model proposal (T32; docs/04_TRD.md ADR05): every provider's answer for an
 * Agent call is reduced to {kind: 'final', text} or {kind: 'plan', steps}. Structured output
 * or function-call syntax grants no authority: steps are only proposals, each validated
 * against the local tool registry, and later against scope, policy and approval (ADR06).
 * Invalid structure -> MODEL_PLAN_INVALID; nothing is repaired, guessed or evaluated.
 */
import { AGENT_LIMITS } from '../limits';
import { parseToolAction, type ToolAction } from './tools';

export const PROPOSAL_MAX_CHARS = 16_000;
export const FINAL_TEXT_MAX_CHARS = 8_000;

export interface ProposedStep {
  action: ToolAction;
  /** Assertion descriptors, validated by the plan schema in T34; must be an array here. */
  checks: unknown[];
}

export type Proposal = { kind: 'final'; text: string } | { kind: 'plan'; steps: ProposedStep[] };
export type ProposalResult = { ok: true; value: Proposal } | { ok: false; code: 'MODEL_PLAN_INVALID' };

const isObject = (v: unknown): v is Record<string, unknown> =>
  typeof v === 'object' && v !== null && !Array.isArray(v);

/** Accepts exactly one JSON object, optionally inside one ```json fence; no prose around it. */
function extractJson(text: string): unknown {
  const trimmed = text.trim();
  const fenced = /^```(?:json)?\s*\n([\s\S]*?)\n```$/.exec(trimmed);
  const body = fenced ? (fenced[1] ?? '') : trimmed;
  if (!body.startsWith('{') || !body.endsWith('}')) return undefined;
  try {
    return JSON.parse(body) as unknown;
  } catch {
    return undefined;
  }
}

export function parseModelProposal(raw: unknown): ProposalResult {
  const bad = { ok: false, code: 'MODEL_PLAN_INVALID' } as const;
  if (typeof raw !== 'string' || raw.length === 0 || raw.length > PROPOSAL_MAX_CHARS) return bad;
  const value = extractJson(raw);
  if (!isObject(value)) return bad;
  if (value.kind === 'final') {
    if (Object.keys(value).length !== 2 || typeof value.text !== 'string') return bad;
    const text = value.text.trim();
    if (text === '' || [...text].length > FINAL_TEXT_MAX_CHARS) return bad;
    return { ok: true, value: { kind: 'final', text } };
  }
  if (value.kind === 'plan') {
    const steps = value.steps;
    if (Object.keys(value).length !== 2 || !Array.isArray(steps)) return bad;
    if (steps.length < 1 || steps.length > AGENT_LIMITS.maxStepsPerPlan) return bad;
    const out: ProposedStep[] = [];
    for (const s of steps) {
      if (!isObject(s) || !Object.keys(s).every((k) => k === 'tool_id' || k === 'args' || k === 'checks'))
        return bad;
      const action = parseToolAction(s.tool_id, s.args);
      if (!action.ok) return bad;
      const checks = s.checks ?? [];
      if (!Array.isArray(checks)) return bad;
      out.push({ action: action.value, checks });
    }
    return { ok: true, value: { kind: 'plan', steps: out } };
  }
  return bad;
}
