/** T152 — what a site bot's question looks like to the model. Synthetic notes only. */
import { describe, expect, it } from 'vitest';
import { LIMITS } from '../../shared/limits';
import { childPrompt } from '../../worker/src/services/childAnswer';

describe('childPrompt', () => {
  it('sends the notes, the language rule and the question as it was typed', () => {
    const { messages, notes } = childPrompt('Where?', 'bn', [{ title: 'Demo rules', body: 'In folder A.' }]);
    expect(notes).toEqual(['Demo rules']);
    expect(messages.map((m) => m.role)).toEqual(['system', 'user']);
    expect(messages[1]?.content).toBe('Where?');
    expect(messages[0]?.content).toContain('## Demo rules\nIn folder A.');
    expect(messages[0]?.content).toContain('Bangla script');
    expect(childPrompt('Where?', 'en', []).messages[0]?.content).toContain('simple English');
  });

  it('leaves out a note that does not fit and does not name it as a source', () => {
    const { messages, notes } = childPrompt('q', 'en', [
      { title: 'Big', body: 'x'.repeat(LIMITS.knowledgeContextMaxChars) },
      { title: 'Small', body: 'fits' },
    ]);
    expect(notes).toEqual(['Small']);
    expect(messages[0]?.content).not.toContain('xxx');
  });
});
