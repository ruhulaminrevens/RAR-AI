import { describe, expect, it } from 'vitest';
import type { ModelEntry } from '../../../shared/contracts/models';
import { autoOrder, isHardQuestion, shortModelName } from '../../../web/src/features/chat/autoModel';

const m = (id: string, provider_id: ModelEntry['provider_id'], image = false): ModelEntry => ({
  id,
  label: id,
  provider_id,
  input_modalities: image ? ['text', 'image'] : ['text'],
  free: true,
});
const ALL = [
  m('openrouter/free', 'openrouter', true),
  m('z-ai/glm-5.3:free', 'openrouter'),
  m('gemini-3.1-flash-lite', 'gemini', true),
  m('gemini-3.5-flash', 'gemini', true),
  m('openai/gpt-oss-120b', 'groq'),
  m('@cf/openai/gpt-oss-20b', 'cloudflare'),
];
const ask = { text: 'কেমন আছেন', hasFiles: false, hasImage: false };
const ids = (over: Partial<Parameters<typeof autoOrder>[1]>) =>
  autoOrder(ALL, { ...ask, ...over }).map((x) => x.id);

describe('Auto model choice (T150)', () => {
  it('sees dates, sums, comparison, code, long text and files as hard', () => {
    for (const text of [
      'লাস্ট কত বছর আগে শীতের মধ্যে রোজা হয়েছিল',
      'দুইটার তুলনা করুন',
      'Explain this',
      '```js\n1\n```',
      'ক'.repeat(281),
    ])
      expect(isHardQuestion(text, false), text).toBe(true);
    expect(isHardQuestion('ধন্যবাদ', true)).toBe(true);
    for (const text of ['কেমন আছেন', 'ধন্যবাদ', 'Thanks a lot', 'Showing up']) {
      expect(isHardQuestion(text, false), text).toBe(false);
    }
  });

  it('starts small talk on the fast model and hard questions on a stronger one; the random router is last', () => {
    expect(ids({})[0]).toBe('gemini-3.1-flash-lite');
    expect(ids({ text: 'কেন এমন হয়?' }).slice(0, 2)).toEqual(['gemini-3.5-flash', 'z-ai/glm-5.3:free']);
    expect(ids({}).at(-1)).toBe('openrouter/free');
  });

  it('keeps only image models for a photo, no Workers AI with files, and moves a failed model to the end', () => {
    expect(ids({ hasImage: true })).toEqual(['gemini-3.1-flash-lite', 'gemini-3.5-flash', 'openrouter/free']);
    expect(ids({ hasFiles: true })).not.toContain('@cf/openai/gpt-oss-20b');
    expect(ids({ failed: 'gemini-3.1-flash-lite' }).at(-1)).toBe('gemini-3.1-flash-lite');
  });

  it('shortens model names', () => {
    expect(shortModelName({ id: 'z-ai/glm-5.3:free', label: 'Z.ai: GLM 5.3 (free)' })).toBe('GLM 5.3');
    expect(shortModelName({ id: 'openai/gpt-oss-120b', label: 'openai/gpt-oss-120b' })).toBe('GPT OSS 120B');
    expect(shortModelName({ id: 'openrouter/free', label: 'Free Models Router' })).toBe('Free Models Router');
  });
});
