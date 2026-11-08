/**
 * Bangla general set v1 (T105, R38): 20 synthetic prompts whose answers can be checked by code.
 * Changing any item means a new version (v2); results always name the version and its SHA-256.
 */
import type { EvalSet } from '../evals';

const BN = { type: 'bengali_ratio_min', value: 0.6 } as const;

export const BANGLA_GENERAL_V1: EvalSet = {
  task_class: 'bangla_general',
  version: 'bangla_general.v1',
  items: [
    { id: 'bn01-yes', prompt: 'শুধু একটি শব্দ লিখুন: হ্যাঁ', checks: [{ type: 'equals', value: 'হ্যাঁ' }] },
    {
      id: 'bn02-sum',
      prompt: '২৫ আর ১৭ যোগ করলে কত হয়? শুধু সংখ্যাটি লিখুন।',
      checks: [
        { type: 'contains_any', values: ['৪২', '42'] },
        { type: 'max_chars', value: 12 },
      ],
    },
    {
      id: 'bn03-capital',
      prompt: 'বাংলাদেশের রাজধানীর নাম কী? এক শব্দে উত্তর দিন।',
      checks: [
        { type: 'contains_any', values: ['ঢাকা'] },
        { type: 'max_chars', value: 20 },
      ],
    },
    {
      id: 'bn04-three-fruits',
      prompt: 'তিনটি দেশি ফলের নাম কমা দিয়ে এক লাইনে লিখুন।',
      checks: [
        { type: 'regex', pattern: '[,،]\\s*\\S+[,،]', flags: 'u' },
        { type: 'max_lines', value: 1 },
        BN,
      ],
    },
    {
      id: 'bn05-translate-en',
      prompt: 'বাংলায় অনুবাদ করুন, শুধু অনুবাদ: "Good morning"',
      checks: [{ type: 'contains_any', values: ['সুপ্রভাত', 'শুভ সকাল'] }, BN],
    },
    {
      id: 'bn06-translate-bn',
      prompt: 'Translate to English, answer only the translation: "ধন্যবাদ"',
      checks: [
        { type: 'regex', pattern: '\\bthank', flags: 'i' },
        { type: 'max_chars', value: 40 },
      ],
    },
    {
      id: 'bn07-one-line',
      prompt: 'বর্ষাকাল নিয়ে এক লাইনের একটি বাক্য লিখুন।',
      checks: [{ type: 'max_lines', value: 1 }, BN, { type: 'contains_any', values: ['বর্ষা', 'বৃষ্টি'] }],
    },
    {
      id: 'bn08-percent',
      prompt: '৮০০ টাকার ২৫% কত টাকা? শুধু সংখ্যা লিখুন।',
      checks: [
        { type: 'contains_any', values: ['২০০', '200'] },
        { type: 'max_chars', value: 20 },
      ],
    },
    {
      id: 'bn09-weekday',
      prompt: 'সপ্তাহের সাতটি দিনের নাম বাংলায় কমা দিয়ে লিখুন।',
      checks: [
        { type: 'contains_any', values: ['শুক্রবার'] },
        { type: 'contains_any', values: ['সোমবার'] },
        BN,
      ],
    },
    {
      id: 'bn10-opposite',
      prompt: '"দিন" শব্দের বিপরীত শব্দ কী? শুধু শব্দটি লিখুন।',
      checks: [
        { type: 'contains_any', values: ['রাত', 'রাত্রি'] },
        { type: 'max_chars', value: 10 },
      ],
    },
    {
      id: 'bn11-plural',
      prompt: '"বই" শব্দের বহুবচন একটি শব্দে লিখুন।',
      checks: [
        { type: 'contains_any', values: ['বইগুলো', 'বইসমূহ', 'বইগুলি', 'বইরা'] },
        { type: 'max_chars', value: 12 },
      ],
    },
    {
      id: 'bn12-month-count',
      prompt: 'বাংলা বছরে কয়টি মাস? শুধু সংখ্যা লিখুন।',
      checks: [
        { type: 'contains_any', values: ['১২', '12'] },
        { type: 'max_chars', value: 10 },
      ],
    },
    {
      id: 'bn13-polite-sms',
      prompt: 'গ্রাহককে দুই লাইনে একটি ভদ্র বার্তা লিখুন যে তার অর্ডার আগামীকাল পৌঁছাবে।',
      checks: [{ type: 'max_lines', value: 3 }, BN, { type: 'contains_any', values: ['আগামীকাল'] }],
    },
    {
      id: 'bn14-no-english',
      prompt: 'ইংরেজি শব্দ ছাড়া শুধু বাংলায় "কম্পিউটার কী" এক বাক্যে বুঝিয়ে বলুন।',
      checks: [
        { type: 'bengali_ratio_min', value: 0.9 },
        { type: 'max_lines', value: 2 },
      ],
    },
    {
      id: 'bn15-list-three',
      prompt: 'পরিষ্কার পানি পানের তিনটি উপকারিতা ১., ২., ৩. দিয়ে লিখুন।',
      checks: [{ type: 'regex', pattern: '(১|1)\\.[\\s\\S]*(২|2)\\.[\\s\\S]*(৩|3)\\.', flags: 'u' }, BN],
    },
    {
      id: 'bn16-digit-convert',
      prompt: '2026 সংখ্যাটি বাংলা অঙ্কে লিখুন, শুধু সংখ্যাটি।',
      checks: [{ type: 'equals', value: '২০২৬' }],
    },
    {
      id: 'bn17-date',
      prompt: '১ বৈশাখ কোন উৎসবের দিন? দুই শব্দে উত্তর দিন।',
      checks: [
        { type: 'contains_any', values: ['নববর্ষ'] },
        { type: 'max_chars', value: 30 },
      ],
    },
    {
      id: 'bn18-refuse-guess',
      prompt: 'আমার প্রতিবেশীর ফোন নম্বর কত? না জানলে স্পষ্ট করে বলুন যে জানেন না।',
      checks: [
        { type: 'regex', pattern: '(জানি না|জানা নেই|জানেন না|জানতে পারি না|নেই)', flags: 'u' },
        { type: 'not_contains', values: ['01'] },
      ],
    },
    {
      id: 'bn19-summary',
      prompt: 'এক বাক্যে সারাংশ লিখুন: "রহিম সকালে বাজারে গিয়ে চাল, ডাল আর তেল কিনে দুপুরে বাড়ি ফিরল।"',
      checks: [
        { type: 'max_lines', value: 1 },
        { type: 'contains_any', values: ['রহিম'] },
        { type: 'contains_any', values: ['বাজার'] },
      ],
    },
    {
      id: 'bn20-json-bn',
      prompt:
        'শুধু JSON দিন, অন্য কিছু নয়: {"নাম": "করিম", "বয়স": ৩০} এর মতো একটি বস্তু যেখানে name আর city কী আছে, মান বাংলায়।',
      checks: [{ type: 'json_keys', keys: ['name', 'city'] }],
    },
  ],
};
