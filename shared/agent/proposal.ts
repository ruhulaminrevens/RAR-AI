/**
 * Normalized model proposal (T32; docs/04_TRD.md ADR05): every provider's answer for an
 * Agent call is reduced to {kind: 'final', text} or {kind: 'plan', steps}. Structured output
 * or function-call syntax grants no authority: steps are only proposals, each validated
 * against the local tool registry, and later against scope, policy and approval (ADR06).
 * Invalid structure -> MODEL_PLAN_INVALID; nothing is repaired, guessed or evaluated.
 */
import { AGENT_LIMITS } from '../limits';
import { sha256Hex } from '../crypto';
import { parseToolAction, TOOL_LIMITS, type ToolAction } from './tools';

export const PROPOSAL_MAX_CHARS = 16_000;
export const FINAL_TEXT_MAX_CHARS = 8_000;

export interface ProposedStep {
  action: ToolAction;
  /** Assertion descriptors, validated by the plan schema in T34; must be an array here. */
  checks: unknown[];
  /**
   * files.write_new only (T38): the exact text to write. A model writes it as args.content;
   * the server replaces it by content_sha256 and content_bytes in the action, so the approved
   * action binds the content, and keeps the text next to the step for the companion.
   */
  content?: string;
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

/**
 * files.write_new step in either form: as the model writes it ({workspace_id, path, content})
 * or as stored after normalization ({workspace_id, path, content_sha256, content_bytes} plus
 * step.content). The content must match the hash and size in both cases.
 */
async function writeStep(
  s: Record<string, unknown>,
): Promise<{ action: ToolAction; content: string } | null> {
  const args = s.args;
  if (!isObject(args)) return null;
  let content: unknown;
  let candidate: Record<string, unknown>;
  if ('content' in args) {
    if (Object.keys(args).length !== 3 || s.content !== undefined) return null;
    content = args.content;
    if (typeof content !== 'string') return null;
    const bytes = new TextEncoder().encode(content).byteLength;
    if (bytes > TOOL_LIMITS.writeMaxBytes) return null;
    candidate = {
      workspace_id: args.workspace_id,
      path: args.path,
      content_sha256: await sha256Hex(content),
      content_bytes: bytes,
    };
  } else {
    content = s.content;
    if (typeof content !== 'string') return null;
    candidate = args;
    if (
      args.content_sha256 !== (await sha256Hex(content)) ||
      args.content_bytes !== new TextEncoder().encode(content).byteLength
    )
      return null;
  }
  const action = parseToolAction('files.write_new', candidate);
  return action.ok ? { action: action.value, content } : null;
}

export async function parseModelProposal(raw: unknown): Promise<ProposalResult> {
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
      if (!isObject(s) || !Object.keys(s).every((k) => ['tool_id', 'args', 'checks', 'content'].includes(k)))
        return bad;
      const checks = s.checks ?? [];
      if (!Array.isArray(checks)) return bad;
      if (s.tool_id === 'files.write_new') {
        const w = await writeStep(s);
        if (!w) return bad;
        out.push({ action: w.action, checks, content: w.content });
        continue;
      }
      if (s.content !== undefined) return bad;
      const action = parseToolAction(s.tool_id, s.args);
      if (!action.ok) return bad;
      out.push({ action: action.value, checks });
    }
    return { ok: true, value: { kind: 'plan', steps: out } };
  }
  return bad;
}

/** The stored/transmitted form of a proposal (write steps carry hash args plus content). */
export function proposalToJson(p: Proposal): Record<string, unknown> {
  if (p.kind === 'final') return { kind: 'final', text: p.text };
  return {
    kind: 'plan',
    steps: p.steps.map((s) => ({
      tool_id: s.action.tool_id,
      args: s.action.args,
      checks: s.checks,
      ...(s.content !== undefined ? { content: s.content } : {}),
    })),
  };
}
