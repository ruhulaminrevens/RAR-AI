import { LIMITS } from '../../../../shared/limits';

export interface NoteText {
  title: string;
  body: string;
}

const cut = (text: string, max: number) => Array.from(text).slice(0, max).join('').trim();
const oneLine = (text: string) => text.normalize('NFC').replace(/\s+/gu, ' ').trim();

/** Splits a long text between paragraphs, then lines, and inside a line only when there is no other way. */
function parts(text: string, max: number): string[] {
  const out: string[] = [];
  let rest = Array.from(text.trim());
  while (rest.length > max) {
    const head = rest.slice(0, max).join('');
    const at = [head.lastIndexOf('\n\n'), head.lastIndexOf('\n'), head.lastIndexOf(' ')].find(
      (i) => i > head.length / 2,
    );
    const piece = at === undefined ? head : head.slice(0, at);
    out.push(piece.trim());
    rest = Array.from(rest.slice(Array.from(piece).length).join('').trim());
  }
  if (rest.length > 0) out.push(rest.join(''));
  return out;
}

/**
 * Notes from a .md or .txt file: every "# Heading" starts a note, and a file without headings is one
 * note named after the file. A text over the limit becomes "Title (2)", "Title (3)" and so on.
 */
export function notesFromFile(fileName: string, text: string): NoteText[] {
  const sections: NoteText[] = [];
  let title = oneLine(fileName.replace(/\.[^.]+$/, '')) || 'Note';
  let lines: string[] = [];
  const close = () => {
    const body = lines.join('\n').normalize('NFC').trim();
    if (body) sections.push({ title, body });
    lines = [];
  };
  for (const line of text.replace(/^\uFEFF/, '').split(/\r\n?|\n/)) {
    const heading = /^# +(\S.*)$/.exec(line);
    if (heading?.[1]) {
      close();
      title = oneLine(heading[1]);
    } else lines.push(line);
  }
  close();
  // One title, one note: a repeated heading must not replace the one before it.
  const used = new Set<string>();
  return sections.flatMap((section) =>
    parts(section.body, LIMITS.knowledgeBodyMaxChars).map((body) => {
      let name = cut(section.title, LIMITS.knowledgeTitleMaxChars);
      for (let n = 2; used.has(name); n += 1)
        name = `${cut(section.title, LIMITS.knowledgeTitleMaxChars - 6)} (${n})`;
      used.add(name);
      return { title: name, body };
    }),
  );
}

/** The same format back, so a downloaded file can be edited and added again. */
export const notesToFile = (notes: readonly NoteText[]) =>
  notes.map((n) => `# ${n.title}\n\n${n.body}\n`).join('\n');
