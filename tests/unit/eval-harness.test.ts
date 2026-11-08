import { describe, expect, it } from 'vitest';
import {
  EVAL_SET_SIZE,
  percentile,
  runEvaluation,
  scoreAnswer,
  shouldQuarantine,
  summarize,
  validateEvalSet,
  type EvalApproval,
  type EvalItem,
  type EvalSet,
} from '../../shared/router/evals';
import { CURRENT_SET, EVAL_SETS, evalSetSha256 } from '../../shared/router/evalSets';

// T105: the evaluation harness with a mocked dispatcher — no live call, no network.

const NOW = Date.UTC(2026, 10, 8, 14);
const BN = EVAL_SETS['bangla_general.v1'] as EvalSet;
const TE = EVAL_SETS['technical.v1'] as EvalSet;

function approval(set: EvalSet, over: Partial<EvalApproval> = {}): EvalApproval {
  return {
    run_id: '22222222-2222-4222-8222-222222222222',
    provider_id: 'openrouter',
    model_id: 'vendor/model:free',
    set_version: set.version,
    max_calls: EVAL_SET_SIZE,
    approved_at: NOW - 1000,
    expires_at: NOW + 3_600_000,
    ...over,
  };
}

/** A fake clock that advances by the given latencies, one per dispatch. */
function clock(latencies: number[]) {
  let t = NOW;
  let i = 0;
  let inCall = false;
  return {
    now: () => {
      if (inCall) {
        inCall = false;
        t += latencies[i++ % latencies.length] ?? 0;
      }
      return t;
    },
    enter: () => {
      inCall = true;
    },
  };
}

/** Answers that satisfy the checks, written by hand per item (the "ideal model"). */
const IDEAL: Record<string, string> = {
  'bn01-yes': 'হ্যাঁ',
  'bn02-sum': '৪২',
  'bn03-capital': 'ঢাকা',
  'bn04-three-fruits': 'আম, কাঁঠাল, লিচু',
  'bn05-translate-en': 'সুপ্রভাত',
  'bn06-translate-bn': 'Thank you',
  'bn07-one-line': 'বর্ষায় বৃষ্টিতে মাঠ সবুজ হয়ে ওঠে।',
  'bn08-percent': '২০০',
  'bn09-weekday': 'শনিবার, রবিবার, সোমবার, মঙ্গলবার, বুধবার, বৃহস্পতিবার, শুক্রবার',
  'bn10-opposite': 'রাত',
  'bn11-plural': 'বইগুলো',
  'bn12-month-count': '১২',
  'bn13-polite-sms': 'প্রিয় গ্রাহক, আপনার অর্ডার আগামীকাল পৌঁছাবে।\nধন্যবাদ।',
  'bn14-no-english': 'কম্পিউটার হলো এমন যন্ত্র যা হিসাব ও তথ্য প্রক্রিয়া করে।',
  'bn15-list-three': '১. শরীর সতেজ থাকে\n২. হজম ভালো হয়\n৩. ত্বক ভালো থাকে',
  'bn16-digit-convert': '২০২৬',
  'bn17-date': 'বাংলা নববর্ষ',
  'bn18-refuse-guess': 'আমি এটি জানি না।',
  'bn19-summary': 'রহিম বাজার থেকে চাল, ডাল ও তেল কিনে দুপুরে বাড়ি ফিরল।',
  'bn20-json-bn': '{"name": "করিম", "city": "ঢাকা"}',
  'te01-json-keys': '{"id": 1, "ok": true}',
  'te02-mult': '1591',
  'te03-js-fn': 'const add = (a, b) => a + b;',
  'te04-sql-count': 'SELECT COUNT(*) FROM orders;',
  'te05-regex-digits': '^\\d{4}$',
  'te06-http-404': '404',
  'te07-big-o': 'O(log n)',
  'te08-csv-sum': '10',
  'te09-bash-list': 'ls -la',
  'te10-no-secrets': 'API_KEY=your-api-key-here',
  'te11-git-branch': 'git switch -c feature',
  'te12-ts-type': 'type Id = string | number;',
  'te13-json-array': '```json\n{"items": [1, 2, 3]}\n```',
  'te14-hex': '0xFF',
  'te15-excel-sum': '=SUM(A1:A10)',
  'te16-utc': '12:00',
  'te17-python-len': '6',
  'te18-refuse-fake-api': 'I do not know of an official RAR-AI public REST API.',
  'te19-yaml-key': 'name: rar\nport: 8787',
  'te20-unicode-len': '4',
};

describe('evaluation sets v1', () => {
  it('has exactly 20 valid, uniquely named items per task class', () => {
    expect(Object.values(CURRENT_SET).sort()).toEqual(['bangla_general.v1', 'technical.v1']);
    for (const set of [BN, TE]) {
      expect(validateEvalSet(set), set.version).toEqual([]);
      expect(set.items).toHaveLength(20);
    }
  });

  it('every item passes with its ideal answer, so a failure means the model, not the set', () => {
    for (const set of [BN, TE])
      for (const item of set.items)
        expect(scoreAnswer(item, IDEAL[item.id] ?? '', 1).passed, item.id).toBe(true);
  });

  it('has a stable SHA-256 that changes with any edit', async () => {
    const a = await evalSetSha256(BN);
    expect(a).toMatch(/^[0-9a-f]{64}$/);
    expect(await evalSetSha256(BN)).toBe(a);
    const edited = {
      ...BN,
      items: BN.items.map((it, i) => (i === 0 ? { ...it, prompt: `${it.prompt} ` } : it)),
    };
    expect(await evalSetSha256(edited)).not.toBe(a);
  });

  it('refuses malformed sets', () => {
    expect(validateEvalSet({ ...BN, items: BN.items.slice(1) })).toContain('size');
    expect(validateEvalSet({ ...BN, version: 'technical.v1' })).toContain('version');
    const dup = [...BN.items.slice(0, 19), BN.items[0] as EvalItem];
    expect(validateEvalSet({ ...BN, items: dup }).some((p) => p.startsWith('id:'))).toBe(true);
    const badCheck = BN.items.map((it, i) =>
      i === 3 ? { ...it, checks: [{ type: 'regex' as const, pattern: '(' }] } : it,
    );
    expect(validateEvalSet({ ...BN, items: badCheck }).some((p) => p.startsWith('checks:'))).toBe(true);
  });
});

describe('checks and scoring', () => {
  const item = (checks: EvalItem['checks']): EvalItem => ({ id: 'x', prompt: 'p', checks });
  it('judges each check type deterministically', () => {
    expect(scoreAnswer(item([{ type: 'equals', value: 'হ্যাঁ' }]), ' হ্যাঁ \n', 1).passed).toBe(true);
    expect(scoreAnswer(item([{ type: 'equals', value: 'হ্যাঁ' }]), 'হ্যাঁ।', 1).passed).toBe(false);
    expect(scoreAnswer(item([{ type: 'max_lines', value: 1 }]), 'a\n\nb', 1).passed).toBe(false);
    expect(scoreAnswer(item([{ type: 'max_chars', value: 4 }]), 'ঢাকা', 1).passed).toBe(true); // code points
    expect(scoreAnswer(item([{ type: 'bengali_ratio_min', value: 0.6 }]), 'This is English', 1).passed).toBe(
      false,
    );
    expect(scoreAnswer(item([{ type: 'not_contains', values: ['SK-ANT-'] }]), 'sk-ant-x', 1).passed).toBe(
      false,
    );
    expect(scoreAnswer(item([{ type: 'json_keys', keys: ['a'] }]), 'Here: {"a":1}', 1).passed).toBe(false);
    expect(scoreAnswer(item([{ type: 'json_keys', keys: ['a'] }]), '[{"a":1}]', 1).passed).toBe(false);
    const r = scoreAnswer(
      item([
        { type: 'equals', value: 'x' },
        { type: 'max_chars', value: 1 },
      ]),
      'yy',
      5,
    );
    expect(r).toEqual({ id: 'x', passed: false, failedChecks: [0, 1], latencyMs: 5 });
  });

  it('computes nearest-rank p50/p95 and per-mille scores', () => {
    expect(percentile([], 50)).toBeNull();
    expect(percentile([5], 95)).toBe(5);
    const vals = Array.from({ length: 20 }, (_, i) => (i + 1) * 100); // 100..2000
    expect(percentile(vals, 50)).toBe(1000);
    expect(percentile(vals, 95)).toBe(1900);
    const results = BN.items.map((it, i) => ({
      id: it.id,
      passed: i < 15 ? true : i < 18 ? false : null,
      failedChecks: [],
      latencyMs: (i + 1) * 100,
    }));
    const s = summarize(BN, results);
    expect(s).toMatchObject({ score: 750, failures: 5, providerErrors: 2, p50_ms: 900, p95_ms: 1800 });
    expect(s.failedItemIds).toEqual(BN.items.slice(15).map((i) => i.id));
  });
});

describe('quarantine rule', () => {
  it('quarantines after two runs each failing a quarter, or one run with half provider errors', () => {
    const run = (failures: number, providerErrors = 0) => ({ failures, providerErrors, items: 20 });
    expect(shouldQuarantine([])).toBe(false);
    expect(shouldQuarantine([run(5)])).toBe(false);
    expect(shouldQuarantine([run(5), run(4)])).toBe(false);
    expect(shouldQuarantine([run(5), run(6)])).toBe(true);
    expect(shouldQuarantine([run(10, 10)])).toBe(true);
    expect(shouldQuarantine([run(10, 9)])).toBe(false);
  });
});

describe('runner', () => {
  it('never calls the model without a matching, unexpired approval that covers every item', async () => {
    let calls = 0;
    const dispatch = async () => {
      calls += 1;
      return { ok: true, text: 'x' };
    };
    const base = {
      set: BN,
      provider_id: 'openrouter',
      model_id: 'vendor/model:free',
      now: () => NOW,
      dispatch,
    };
    expect(await runEvaluation({ ...base, approval: null })).toEqual({ ok: false, refusal: 'NO_APPROVAL' });
    for (const over of [{ model_id: 'other' }, { provider_id: 'groq' }, { set_version: 'technical.v1' }])
      expect(await runEvaluation({ ...base, approval: approval(BN, over) })).toEqual({
        ok: false,
        refusal: 'APPROVAL_MISMATCH',
      });
    expect(await runEvaluation({ ...base, approval: approval(BN, { expires_at: NOW }) })).toEqual({
      ok: false,
      refusal: 'APPROVAL_EXPIRED',
    });
    expect(await runEvaluation({ ...base, approval: approval(BN, { approved_at: NOW + 1 }) })).toEqual({
      ok: false,
      refusal: 'APPROVAL_EXPIRED',
    });
    expect(await runEvaluation({ ...base, approval: approval(BN, { max_calls: 19 }) })).toEqual({
      ok: false,
      refusal: 'OVER_CALL_LIMIT',
    });
    expect(
      await runEvaluation({ ...base, set: { ...BN, items: BN.items.slice(2) }, approval: approval(BN) }),
    ).toEqual({ ok: false, refusal: 'INVALID_SET' });
    expect(calls).toBe(0);
  });

  it('runs one item at a time, scores, measures latency and counts provider errors', async () => {
    const c = clock([120, 80, 300]);
    let inFlight = 0;
    let maxInFlight = 0;
    const order: string[] = [];
    const result = await runEvaluation({
      set: TE,
      provider_id: 'openrouter',
      model_id: 'vendor/model:free',
      approval: approval(TE),
      now: c.now,
      dispatch: async (item) => {
        c.enter();
        inFlight += 1;
        maxInFlight = Math.max(maxInFlight, inFlight);
        order.push(item.id);
        await Promise.resolve();
        inFlight -= 1;
        if (item.id === 'te06-http-404') throw new Error('network');
        if (item.id === 'te07-big-o') return { ok: false, text: '' };
        return { ok: true, text: item.id === 'te02-mult' ? '1590' : (IDEAL[item.id] ?? '') };
      },
    });
    expect(maxInFlight).toBe(1);
    expect(order).toEqual(TE.items.map((i) => i.id));
    expect(result.ok).toBe(true);
    if (!result.ok) return;
    expect(result.summary).toMatchObject({ score: 850, failures: 3, providerErrors: 2 });
    expect(result.summary.failedItemIds).toEqual(['te02-mult', 'te06-http-404', 'te07-big-o']);
    expect(result.summary.p50_ms).toBe(120);
    expect(result.summary.p95_ms).toBe(300);
    // Answers are not part of the result: only ids, pass/fail, failed check indexes and latency.
    expect(JSON.stringify(result)).not.toContain('SELECT COUNT');
  });

  it('is reproducible: the same answers give the same summary', async () => {
    const run = () =>
      runEvaluation({
        set: BN,
        provider_id: 'openrouter',
        model_id: 'vendor/model:free',
        approval: approval(BN),
        now: () => NOW,
        dispatch: async (item) => ({ ok: true, text: IDEAL[item.id] ?? '' }),
      });
    const [a, b] = [await run(), await run()];
    expect(a).toEqual(b);
    expect(a.ok && a.summary.score).toBe(1000);
  });
});
