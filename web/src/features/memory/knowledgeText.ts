import { useI18n } from '../../lib/i18n';

/** Strings of the Knowledge section (T151), beside their lazily loaded page (N03 budget). */
const EN = {
  title: 'Knowledge',
  hint: 'Notes about your projects, websites and work rules. Only the ones that match a question are sent to the AI. Leave out customer and money data.',
  usage: '{count} of {maxNotes} notes · {chars} of {maxChars} characters',
  file: 'Add file',
  add: 'New note',
  download: 'Download',
  find: 'Find in knowledge',
  noMatch: 'No note matches.',
  empty: 'No notes yet. Add a .md or .txt file; each “# Heading” becomes a note.',
  name: 'Title',
  body: 'Text',
  bodyHint: 'Up to {max} characters',
  added: '{count} notes saved.',
  deleted: 'Note deleted.',
  deleteTitle: 'Delete this note?',
  deleteBody: 'RAR-AI will no longer know what it says.',
  full: 'Knowledge is full. Delete or shorten a note first.',
  exists: 'A note with this title already exists.',
  noText: 'There is no text in this file.',
  share: 'Show to bots',
  shared: 'Bots',
  sharedOn: 'Your site bots can use this note.',
  sharedOff: 'Your site bots no longer use this note.',
  tooBig: 'This file is too large. Use a .md or .txt file under 1 MB.',
};
export type KnowledgeText = Record<keyof typeof EN, string>;

const BN: KnowledgeText = {
  title: 'কাজের knowledge',
  hint: 'Project, website আর অফিসের নিয়মের note। প্রশ্নের সঙ্গে যেটা মেলে শুধু সেটা AI-এর কাছে যায়। Customer বা টাকার data রাখবেন না।',
  usage: '{maxNotes}টির মধ্যে {count}টি note · {maxChars} অক্ষরের মধ্যে {chars}',
  file: 'File যোগ',
  add: 'নতুন note',
  download: 'Download',
  find: 'Knowledge-এ খুঁজুন',
  noMatch: 'মিলে যাওয়া note নেই।',
  empty: 'এখনো note নেই। .md বা .txt file দিন; প্রতিটি “# শিরোনাম” একটি note হবে।',
  name: 'শিরোনাম',
  body: 'লেখা',
  bodyHint: 'সর্বোচ্চ {max} অক্ষর',
  added: '{count}টি note রাখা হয়েছে।',
  deleted: 'Note মোছা হয়েছে।',
  deleteTitle: 'এই note মুছবেন?',
  deleteBody: 'এতে যা লেখা আছে RAR-AI আর জানবে না।',
  full: 'Knowledge ভরে গেছে। আগে একটি note মুছুন বা ছোট করুন।',
  exists: 'এই শিরোনামে আগেই একটি note আছে।',
  noText: 'এই file-এ কোনো লেখা নেই।',
  share: 'Bot-কে দেখাও',
  shared: 'Bot',
  sharedOn: 'আপনার site-এর bot এই note দেখতে পাবে।',
  sharedOff: 'Bot আর এই note দেখবে না।',
  tooBig: 'File-টা অনেক বড়। 1 MB-এর ছোট .md বা .txt file দিন।',
};

export function useKnowledgeText() {
  const { locale, formatNumber } = useI18n();
  const text = locale === 'bn' ? BN : EN;
  return (key: keyof KnowledgeText, values: Record<string, number> = {}) =>
    text[key].replace(/\{(\w+)\}/g, (_, name: string) => formatNumber(values[name] ?? 0));
}
