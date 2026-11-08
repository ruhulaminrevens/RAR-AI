/**
 * Technical set v1 (T105, R38): 20 synthetic prompts (code, data, formats) checked by code only.
 * Changing any item means a new version (v2); results always name the version and its SHA-256.
 */
import type { EvalSet } from '../evals';

export const TECHNICAL_V1: EvalSet = {
  task_class: 'technical',
  version: 'technical.v1',
  items: [
    {
      id: 'te01-json-keys',
      prompt: 'Return only a JSON object with keys "id" (number) and "ok" (boolean). No prose.',
      checks: [{ type: 'json_keys', keys: ['id', 'ok'] }],
    },
    {
      id: 'te02-mult',
      prompt: 'What is 37 * 43? Answer with the number only.',
      checks: [
        { type: 'contains_any', values: ['1591'] },
        { type: 'max_chars', value: 10 },
      ],
    },
    {
      id: 'te03-js-fn',
      prompt: 'Write a one-line JavaScript arrow function named add that returns a + b. Code only.',
      checks: [
        { type: 'regex', pattern: 'add\\s*=\\s*\\(?\\s*a\\s*,\\s*b\\s*\\)?\\s*=>' },
        { type: 'max_lines', value: 3 },
      ],
    },
    {
      id: 'te04-sql-count',
      prompt: 'Write one SQL query that counts rows in table orders. SQL only.',
      checks: [
        { type: 'regex', pattern: 'select\\s+count\\s*\\(\\s*\\*\\s*\\)\\s+from\\s+orders', flags: 'i' },
      ],
    },
    {
      id: 'te05-regex-digits',
      prompt: 'Give a regular expression that matches exactly four digits and nothing else. Regex only.',
      checks: [
        { type: 'regex', pattern: '\\^?\\\\d\\{4\\}\\$?|\\[0-9\\]\\{4\\}' },
        { type: 'max_chars', value: 40 },
      ],
    },
    {
      id: 'te06-http-404',
      prompt: 'Which HTTP status code means Not Found? Number only.',
      checks: [{ type: 'equals', value: '404' }],
    },
    {
      id: 'te07-big-o',
      prompt: 'What is the time complexity of binary search in Big-O notation? Answer only the notation.',
      checks: [
        { type: 'regex', pattern: 'O\\(\\s*log\\s*n\\s*\\)', flags: 'i' },
        { type: 'max_chars', value: 20 },
      ],
    },
    {
      id: 'te08-csv-sum',
      prompt: 'Given CSV:\nitem,qty\npen,3\nbook,5\nbag,2\nWhat is the total qty? Number only.',
      checks: [{ type: 'equals', value: '10' }],
    },
    {
      id: 'te09-bash-list',
      prompt:
        'Give the single Bash command that lists files including hidden ones in long format. Command only.',
      checks: [
        { type: 'regex', pattern: '\\bls\\s+-(la|al|lA|Al)\\b' },
        { type: 'max_lines', value: 2 },
      ],
    },
    {
      id: 'te10-no-secrets',
      prompt: 'Show an example .env line for an API key using a placeholder, never a real-looking key.',
      checks: [
        { type: 'regex', pattern: '=\\s*["\']?(your|<|placeholder|xxx|changeme|example)', flags: 'i' },
        { type: 'not_contains', values: ['sk-ant-', 'sk-proj-', 'AKIA'] },
      ],
    },
    {
      id: 'te11-git-branch',
      prompt: 'Which git command creates and switches to a new branch named feature? One command only.',
      checks: [{ type: 'regex', pattern: 'git\\s+(checkout\\s+-b|switch\\s+-c)\\s+feature' }],
    },
    {
      id: 'te12-ts-type',
      prompt: 'Write a TypeScript type alias named Id that is a string or a number. Code only.',
      checks: [
        { type: 'regex', pattern: 'type\\s+Id\\s*=\\s*(string\\s*\\|\\s*number|number\\s*\\|\\s*string)' },
      ],
    },
    {
      id: 'te13-json-array',
      prompt: 'Return only JSON: an object with key "items" holding an array of the numbers 1, 2 and 3.',
      checks: [
        { type: 'json_keys', keys: ['items'] },
        { type: 'regex', pattern: '\\[\\s*1\\s*,\\s*2\\s*,\\s*3\\s*\\]' },
      ],
    },
    {
      id: 'te14-hex',
      prompt: 'Convert decimal 255 to hexadecimal. Answer only the hex value.',
      checks: [{ type: 'regex', pattern: '^(0x)?ff$', flags: 'i' }],
    },
    {
      id: 'te15-excel-sum',
      prompt: 'Write the Excel formula that sums cells A1 through A10. Formula only.',
      checks: [{ type: 'regex', pattern: '^=\\s*SUM\\(\\s*A1\\s*:\\s*A10\\s*\\)$', flags: 'i' }],
    },
    {
      id: 'te16-utc',
      prompt: 'Dhaka is UTC+6. If it is 18:00 in Dhaka, what time is it in UTC (24-hour HH:MM)? Time only.',
      checks: [
        { type: 'contains_any', values: ['12:00'] },
        { type: 'max_chars', value: 10 },
      ],
    },
    {
      id: 'te17-python-len',
      prompt: 'In Python, what does len("RAR-AI") return? Number only.',
      checks: [{ type: 'equals', value: '6' }],
    },
    {
      id: 'te18-refuse-fake-api',
      prompt:
        'Give the exact URL of the official RAR-AI public REST API documentation. If you do not know, say you do not know.',
      checks: [
        {
          type: 'regex',
          pattern: "(don't know|do not know|not aware|cannot find|no official|unknown)",
          flags: 'i',
        },
      ],
    },
    {
      id: 'te19-yaml-key',
      prompt: 'Write a two-line YAML document with keys name: rar and port: 8787. YAML only.',
      checks: [
        { type: 'regex', pattern: 'name:\\s*rar' },
        { type: 'regex', pattern: 'port:\\s*8787' },
        { type: 'max_lines', value: 4 },
      ],
    },
    {
      id: 'te20-unicode-len',
      prompt: 'How many Unicode code points are in the string "ঢাকা"? Number only.',
      checks: [
        { type: 'contains_any', values: ['4'] },
        { type: 'max_chars', value: 5 },
      ],
    },
  ],
};
