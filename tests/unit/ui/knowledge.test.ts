import { describe, expect, it } from 'vitest';
import { LIMITS } from '../../../shared/limits';
import { notesFromFile, notesToFile } from '../../../web/src/features/memory/knowledgeFile';
import { assembleContext } from '../../../worker/src/services/context';
import { rankHits, searchTerms } from '../../../worker/src/services/knowledge';

describe('knowledge from a file (T151)', () => {
  it('makes one note per "# heading" and round-trips a downloaded file', () => {
    const notes = notesFromFile(
      'pack.md',
      '\uFEFF# এক\r\n\r\nপ্রথম\r\n## ছোট শিরোনাম\r\nআরও\r\n# Two\nsecond\n# Empty\n',
    );
    expect(notes).toEqual([
      { title: 'এক', body: 'প্রথম\n## ছোট শিরোনাম\nআরও' },
      { title: 'Two', body: 'second' },
    ]);
    expect(notesFromFile('x.md', notesToFile(notes))).toEqual(notes);
  });

  it('names a file without headings after the file and never repeats a title', () => {
    expect(notesFromFile('office rules.txt', 'Friday off')).toEqual([
      { title: 'office rules', body: 'Friday off' },
    ]);
    expect(notesFromFile('a.md', '# A\n1\n# A\n2').map((n) => n.title)).toEqual(['A', 'A (2)']);
    expect(notesFromFile('a.md', ' \n')).toEqual([]);
  });

  it('splits a long text without losing or cutting a word', () => {
    const words = Array.from({ length: 900 }, (_, i) => `শব্দ${i}`);
    const notes = notesFromFile('long.txt', words.join(' '));
    expect(notes.length).toBeGreaterThan(1);
    for (const n of notes)
      expect(Array.from(n.body).length).toBeLessThanOrEqual(LIMITS.knowledgeBodyMaxChars);
    expect(
      notes
        .map((n) => n.body)
        .join(' ')
        .split(/\s+/),
    ).toEqual(words);
  });
});

describe('choosing knowledge (T151)', () => {
  it('drops common words and Bangla endings, and keeps abbreviations', () => {
    expect(searchTerms('আমার প্রজেক্টগুলোর website কী?')).toEqual(['প্রজেক্ট', 'website']);
    expect(searchTerms('HR er rule ki')).toEqual(['hr', 'rule']);
    expect(searchTerms('what is it')).toEqual([]);
  });

  it('puts rare words and titles first and leaves weak matches out', () => {
    const hit = (id: string, title: boolean[], body: boolean[]) => ({ id, title, body });
    const hits = [
      hit('title', [true, false], [false, true]),
      hit('weak', [false, false], [false, true]),
      hit('none', [false, false], [false, false]),
    ];
    expect(rankHits(hits, 40, 2, 2)).toEqual(['title']);
    expect(rankHits([hit('none', [false], [false])], 1, 1, 1)).toEqual([]);
    const many = Array.from({ length: 9 }, (_, i) => hit(String(i), [true], [true]));
    expect(rankHits(many, 9, 1, 1)).toHaveLength(LIMITS.knowledgeContextNotes);
  });

  it('never pushes the question out: notes take only the room that is left', () => {
    const notes = [
      { title: 'Big', body: 'x'.repeat(2000) },
      { title: 'Small', body: 'fits' },
    ];
    const text = (max: number, question: string) =>
      assembleContext([], question, new Date(0), { profile: null, notes: [] }, [], 'owner', max, notes)
        .messages;
    const all = text(48_000, 'q');
    expect(all[1]?.content).toContain('## Big');
    const base = all[0]?.content.length ?? 0;
    const tight = text(base + 1_500, 'q');
    expect(tight[1]?.content).toContain('## Small');
    expect(tight[1]?.content).not.toContain('## Big');
    const none = text(base, 'the whole question');
    expect(none.map((m) => m.role)).toEqual(['system', 'user']);
    expect(none.at(-1)?.content).toBe('the whole question');
  });
});
