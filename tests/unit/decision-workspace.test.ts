import { describe, expect, it } from 'vitest';
import {
  prepareDecision,
  parseAiSuggestions,
  reuseDecision,
  metadata,
  type DecisionDraft,
} from '../../shared/decision/workspace';
import { evaluateDecision } from '../../shared/decision/intelligence';

const draft: DecisionDraft = {
  question: 'কোন প্রকল্প আগে করা উচিত?',
  domain: 'planning',
  options: [
    { id: 1, label: 'Project A', benefit: 90, effort: 20, evidence: 85, risk: 'low', reversible: true },
    { id: 2, label: 'Project B', benefit: 50, effort: 40, evidence: 80, risk: 'low', reversible: true },
  ],
};
describe('decision workspace', () => {
  it('normalizes natural-language labels and keeps them out of numeric metadata', () => {
    const p = prepareDecision({ ...draft, question: ' ' + draft.question + '  ' });
    expect(p.ok).toBe(true);
    if (!p.ok) return;
    expect(p.draft.question).toBe(draft.question);
    expect(p.result).toEqual(evaluateDecision(metadata(draft)));
    expect(p.result.selected).toBe(1);
    expect(JSON.stringify(metadata(draft))).not.toContain('Project A');
    expect(JSON.stringify(metadata(draft))).not.toContain(draft.question);
  });
  it('forces review for sensitive domains and unknown evidence', () => {
    for (const domain of ['finance', 'security', 'production', 'permissions', 'unknown']) {
      const p = prepareDecision({ ...draft, domain });
      expect(p.ok && p.result.selected).toBeNull();
    }
    const p = prepareDecision(reuseDecision(draft));
    expect(p.ok && p.result.selected).toBeNull();
  });
  it('rejects unknown fields, secrets, duplicate labels and malformed ratings', () => {
    expect(prepareDecision({ ...draft, selected: 1 })).toEqual({ ok: false, code: 'VALIDATION' });
    expect(prepareDecision({ ...draft, question: 'password: Synthetic123!' })).toEqual({
      ok: false,
      code: 'MEMORY_SECRET',
    });
    expect(
      prepareDecision({ ...draft, options: [draft.options[0], { ...draft.options[1], label: 'Project A' }] }),
    ).toEqual({ ok: false, code: 'VALIDATION' });
    expect(
      prepareDecision({ ...draft, options: [draft.options[0], { ...draft.options[1], benefit: 101 }] }),
    ).toEqual({ ok: false, code: 'VALIDATION' });
  });
  it('imports only untrusted AI labels/estimates and resets risk/evidence', () => {
    const value = JSON.stringify([
      { label: 'A', benefit: 80, effort: 30 },
      { label: 'B', benefit: 70, effort: 40 },
    ]);
    expect(parseAiSuggestions(value)?.map((o) => [o.risk, o.evidence, o.reversible])).toEqual([
      ['unknown', 0, false],
      ['unknown', 0, false],
    ]);
    expect(
      parseAiSuggestions(
        JSON.stringify([
          { label: 'A', benefit: 80, effort: 30, evidence: 100 },
          { label: 'B', benefit: 70, effort: 40 },
        ]),
      ),
    ).toBeNull();
    expect(parseAiSuggestions(value.replace('"A"', '"password: Synthetic123!"'))).toBeNull();
    expect(parseAiSuggestions('not JSON')).toBeNull();
    expect(parseAiSuggestions('[]')).toBeNull();
  });
});
