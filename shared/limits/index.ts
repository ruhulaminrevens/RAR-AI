/**
 * Product limits from docs/01_PRD.md, docs/04_TRD.md and docs/05_Schema.md.
 * Shared by browser and Worker for display/early validation; the Worker
 * always re-enforces them server-side.
 */
export const LIMITS = {
  promptMaxChars: 12_000,
  outputMaxChars: 32_000,
  titleMaxChars: 120,
  modelIdMaxChars: 200,
  conversationPageSize: 30,
  turnPageMax: 100,
  contextMaxTurns: 12,
  contextMaxChars: 24_000,
  maxOutputTokens: 2_048,
  dailyAttemptLimit: 45,
  geminiDailyAttemptDefault: 20,
  geminiDailyAttemptMax: 250,
  groqDailyAttemptDefault: 50,
  groqDailyAttemptMax: 1_000,
  minuteAttemptLimit: 10,
  modelLeaseMs: 120_000,
  providerDeadlineMs: 90_000,
  providerIdleTimeoutMs: 30_000,
  modelRegistryCacheMs: 300_000,
  importMaxBytes: 5 * 1024 * 1024,
  importMaxConversations: 100,
  importMaxTurns: 1_000,
  usageRetentionDays: 30,
  memoryMaxNotes: 100,
  memoryNoteMaxChars: 500,
  memoryProfileMaxChars: 1_500,
  memoryTotalMaxChars: 8_000,
} as const;

/**
 * Verified Cloudflare D1 Free-plan limits recorded at T00 (2026-10-30,
 * https://developers.cloudflare.com/d1/platform/limits/). Statement design
 * must stay within these; a db.batch() counts as one query.
 */
export const D1_LIMITS = {
  boundParametersPerStatement: 100,
  statementMaxBytes: 100_000,
  rowMaxBytes: 2_000_000,
  queriesPerInvocationFree: 50,
  queryMaxDurationMs: 30_000,
} as const;
