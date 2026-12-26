import { evaluateDecisionOptions, type DecisionResult } from './intelligence';
import { detectSecrets } from '../router/dataClass';

/** Human-reviewed dataset; labels/question never enter numeric policy or provider calls. */
export const DECISION_DOMAINS = [
  'unknown',
  'planning',
  'analysis',
  'draft',
  'finance',
  'security',
  'production',
  'permissions',
  'external-write',
  'policy-change',
] as const;
export type DecisionDomain = (typeof DECISION_DOMAINS)[number];
export const DECISION_OUTCOMES = ['pending', 'helpful', 'not_helpful', 'uncertain'] as const;
export type DecisionOutcome = (typeof DECISION_OUTCOMES)[number];
export const MAX_DECISIONS = 100;
export const MAX_QUESTION = 800;
export const MAX_OPTION_LABEL = 120;
export const MAX_FEEDBACK = 500;
export const MAX_OPTIONS = 10;

export interface DecisionOption {
  id: number;
  label: string;
  benefit: number;
  effort: number;
  evidence: number;
  risk: 'low' | 'high' | 'unknown';
  reversible: boolean;
}
export interface DecisionDraft {
  question: string;
  domain: DecisionDomain;
  options: DecisionOption[];
}
export interface DecisionRecord {
  id: string;
  draft: DecisionDraft;
  result: DecisionResult;
  outcome: DecisionOutcome;
  feedback: string;
  revision: number;
  created_at: number;
  updated_at: number;
}
export type DecisionList = { items: DecisionRecord[]; limit: number };

function object(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}
function exact(value: unknown, keys: readonly string[]): value is Record<string, unknown> {
  return (
    object(value) && Object.keys(value).length === keys.length && keys.every((k) => Object.hasOwn(value, k))
  );
}
export function normalizeDecisionText(value: unknown, max: number, empty = false): string | null {
  if (typeof value !== 'string') return null;
  const text = value.normalize('NFC').replace(/\r\n?/g, '\n').trim();
  if ((!empty && !text) || Array.from(text).length > max) return null;
  for (const ch of text) {
    const cp = ch.codePointAt(0) ?? 0;
    if (
      (cp < 32 && cp !== 9 && cp !== 10) ||
      (cp >= 0x7f && cp <= 0x9f) ||
      (cp >= 0xd800 && cp <= 0xdfff) ||
      cp === 0x2028 ||
      cp === 0x2029
    )
      return null;
  }
  return text;
}
export function metadata(draft: DecisionDraft) {
  return {
    schema: 1,
    kind: 'decision',
    domain: draft.domain,
    options: draft.options.map(({ id, benefit, effort, evidence, risk, reversible }) => ({
      id,
      benefit,
      effort,
      evidence,
      risk,
      reversible,
    })),
  };
}
export type PreparedDecision =
  | { ok: true; draft: DecisionDraft; result: DecisionResult }
  | { ok: false; code: 'VALIDATION' | 'MEMORY_SECRET' };

export function prepareDecision(value: unknown): PreparedDecision {
  const bad = { ok: false, code: 'VALIDATION' } as const;
  if (!exact(value, ['question', 'domain', 'options'])) return bad;
  const question = normalizeDecisionText(value.question, MAX_QUESTION);
  if (
    !question ||
    typeof value.domain !== 'string' ||
    !(DECISION_DOMAINS as readonly string[]).includes(value.domain) ||
    !Array.isArray(value.options) ||
    value.options.length < 2 ||
    value.options.length > MAX_OPTIONS
  )
    return bad;
  const options: DecisionOption[] = [];
  for (const item of value.options as unknown[]) {
    if (!exact(item, ['id', 'label', 'benefit', 'effort', 'evidence', 'risk', 'reversible'])) return bad;
    const label = normalizeDecisionText(item.label, MAX_OPTION_LABEL);
    if (!label || label.includes('\n') || label.includes('\t')) return bad;
    if (
      typeof item.id !== 'number' ||
      typeof item.benefit !== 'number' ||
      typeof item.effort !== 'number' ||
      typeof item.evidence !== 'number' ||
      (item.risk !== 'low' && item.risk !== 'high' && item.risk !== 'unknown') ||
      typeof item.reversible !== 'boolean'
    )
      return bad;
    options.push({
      id: item.id,
      label,
      benefit: item.benefit,
      effort: item.effort,
      evidence: item.evidence,
      risk: item.risk,
      reversible: item.reversible,
    });
  }
  if (new Set(options.map((o) => o.label.toLowerCase())).size !== options.length) return bad;
  const draft: DecisionDraft = { question, domain: value.domain as DecisionDomain, options };
  if (detectSecrets([question, ...options.map((o) => o.label)].join('\n')).length)
    return { ok: false, code: 'MEMORY_SECRET' };
  const result = evaluateDecisionOptions(metadata(draft));
  if (!result) return bad;
  return { ok: true, draft, result };
}

/** Only draft labels & subjective scores are accepted from AI output. No permission, risk, or evidence claim. */
export function parseAiSuggestions(text: string): DecisionOption[] | null {
  if (text.length > 16000) return null;
  let value: unknown;
  try {
    value = JSON.parse(
      text.trim().replace(/^\x60\x60\x60(?:json)?\s*\n([\s\S]*?)\n\x60\x60\x60$/i, '$1'),
    ) as unknown;
  } catch {
    return null;
  }
  if (!Array.isArray(value) || value.length < 2 || value.length > MAX_OPTIONS) return null;
  const options: DecisionOption[] = [];
  for (const row of value as unknown[]) {
    if (!exact(row, ['label', 'benefit', 'effort'])) return null;
    const label = normalizeDecisionText(row.label, MAX_OPTION_LABEL);
    if (!label || label.includes('\n') || label.includes('\t') || detectSecrets(label).length) return null;
    const { benefit, effort } = row;
    if (
      typeof benefit !== 'number' ||
      typeof effort !== 'number' ||
      !Number.isInteger(benefit) ||
      !Number.isInteger(effort) ||
      benefit < 0 ||
      benefit > 100 ||
      effort < 0 ||
      effort > 100
    )
      return null;
    options.push({
      id: options.length + 1,
      label,
      benefit,
      effort,
      evidence: 0,
      risk: 'unknown',
      reversible: false,
    });
  }
  return new Set(options.map((o) => o.label.toLowerCase())).size === options.length ? options : null;
}

/** Reusing a decision never carries old evidence/risk classification forward. */
export function reuseDecision(draft: DecisionDraft): DecisionDraft {
  return {
    ...draft,
    domain: 'unknown',
    options: draft.options.map((o) => ({ ...o, evidence: 0, risk: 'unknown', reversible: false })),
  };
}
