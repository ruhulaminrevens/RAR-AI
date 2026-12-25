/** T163 (ADR18): the site bots' paid model, its configuration, worst-case cost and answer checks. Synthetic values. */
import { describe, expect, it } from 'vitest';
import type { Env } from '../../worker/src/env';
import {
  childAiConfig,
  childAiPrompt,
  readChildAiAnswer,
  reportedMicroUsd,
  utcMonthStart,
  worstCaseMicroUsd,
} from '../../worker/src/services/childAi';

const NOW = Date.UTC(2026, 11, 26, 3);
const base = {
  GEMINI_CHILD_API_KEY: 'synthetic-child-key',
  CHILD_AI_MODEL: 'gemini-3.1-flash-lite',
  CHILD_AI_PRICE: '0.25/1.50@2026-12-25',
  CHILD_AI_MONTHLY_USD: '5',
  CHILD_AI_DATA_POLICY: 'gemini@2026-03-23',
} as unknown as Env;

describe('childAiConfig', () => {
  it('reads a complete configuration', () => {
    expect(childAiConfig(base, NOW)).toEqual({
      apiKey: 'synthetic-child-key',
      model: 'gemini-3.1-flash-lite',
      priceIn: 0.25,
      priceOut: 1.5,
      monthlyCapMicroUsd: 5_000_000,
    });
  });
  it.each([
    ['no key', { GEMINI_CHILD_API_KEY: '' }],
    ['the free key', { GEMINI_API_KEY: 'synthetic-child-key' }],
    ['not a Gemini model', { CHILD_AI_MODEL: 'openai/gpt-5' }],
    ['no price', { CHILD_AI_PRICE: '' }],
    ['a price checked in the future', { CHILD_AI_PRICE: '0.25/1.50@2026-12-27' }],
    ['a price older than 120 days', { CHILD_AI_PRICE: '0.25/1.50@2026-08-01' }],
    ['an impossible date', { CHILD_AI_PRICE: '0.25/1.50@2026-02-30' }],
    ['a zero price', { CHILD_AI_PRICE: '0/1.50@2026-12-25' }],
    ['no data policy', { CHILD_AI_DATA_POLICY: '' }],
    ['another provider policy', { CHILD_AI_DATA_POLICY: 'openai@2026-03-23' }],
    ['no cap', { CHILD_AI_MONTHLY_USD: '' }],
    ['a cap above the ceiling', { CHILD_AI_MONTHLY_USD: '51' }],
  ])('is closed with %s', (_, over) => {
    expect(childAiConfig({ ...base, ...over } as Env, NOW)).toBeNull();
  });
});

function config() {
  const cfg = childAiConfig(base, NOW);
  if (!cfg) throw new Error('configuration expected');
  return cfg;
}

describe('cost', () => {
  const cfg = config();
  it('reserves every character as a token plus the whole output budget', () => {
    const messages = [{ role: 'user' as const, content: 'ক'.repeat(1000) }];
    expect(worstCaseMicroUsd(cfg, messages)).toBe(250 + 900);
  });
  it('settles with what the provider reported, or not at all', () => {
    expect(reportedMicroUsd(cfg, { input: 1200, output: 80 })).toBe(420);
    expect(reportedMicroUsd(cfg, undefined)).toBeNull();
  });
  it('keys the month in UTC', () => {
    expect(utcMonthStart(Date.UTC(2026, 11, 31, 23, 59))).toBe(Date.UTC(2026, 11, 1));
  });
});

describe('prompt and answer', () => {
  it('sends facts with their ids, the conversation in order, and public rules for the shop', () => {
    const p = childAiPrompt({
      child: 'nabiad-shop',
      role: 'customer',
      question: 'এর মধ্যে কোনটা ভালো?',
      lang: 'bn',
      turns: [
        { who: 'user', text: 'fresh perfume' },
        { who: 'bot', text: 'এগুলো দেখুন' },
      ],
      facts: [{ id: 7, text: 'Demo EDP' }, { text: 'Delivery: Dhaka 60' }],
      notes: [],
    });
    expect(p.messages.map((m) => m.role)).toEqual(['system', 'user', 'assistant', 'user']);
    expect(p.messages[0]?.content).toContain('[7] Demo EDP');
    expect(p.messages[0]?.content).toContain('- Delivery: Dhaka 60');
    expect(p.messages[0]?.content).toContain('never talk about costs');
    expect([...p.ids]).toEqual([7]);
    const staff = childAiPrompt({
      child: 'finance',
      role: 'admin',
      question: 'x',
      lang: 'en',
      turns: [],
      facts: [],
      notes: [],
    });
    expect(staff.messages[0]?.content).not.toContain('never talk about costs');
  });
  it('keeps picks among the ids sent and survives text that is not JSON', () => {
    const ids = new Set([1, 2]);
    expect(readChildAiAnswer('```json\n{"text":"এটা নিন","picks":[2,9,2,"1"]}\n```', ids)).toEqual({
      text: 'এটা নিন',
      picks: [2],
    });
    expect(readChildAiAnswer('শুধু লেখা', ids)).toEqual({ text: 'শুধু লেখা', picks: [] });
    expect(readChildAiAnswer('{"broken": ', ids)).toEqual({ text: '', picks: [] });
  });
});
