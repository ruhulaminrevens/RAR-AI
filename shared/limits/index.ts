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
  contextMaxChars: 48_000,
  maxOutputTokens: 2_048,
  /** OpenRouter free answers per UTC day when DAILY_ATTEMPT_LIMIT is unset (45 < 50, the free limit without credits). */
  dailyAttemptLimit: 45,
  /**
   * T158: the highest DAILY_ATTEMPT_LIMIT the Worker accepts. OpenRouter allows 1,000 free requests a
   * day once at least 10 credits were purchased (https://openrouter.ai/docs/api-reference/limits,
   * read 2026-12-25); the operator raises the limit above 50 only for such an account.
   */
  openrouterDailyAttemptMax: 1_000,
  /** T158: at most this many free OpenRouter models are taken from the live list when FREE_MODEL_ALLOWLIST holds `*:free`. */
  autoFreeModelsMax: 30,
  geminiDailyAttemptDefault: 20,
  geminiDailyAttemptMax: 250,
  groqDailyAttemptDefault: 50,
  groqDailyAttemptMax: 1_000,
  /** Workers AI account-wide calls per UTC day before the neuron ceiling (T96b). */
  workersAiDailyAttemptDefault: 20,
  minuteAttemptLimit: 10,
  /** ADR11 invited members (R33): at most 25 besides the owner (T158; was 10). */
  maxMembers: 25,
  memberDailyLimitMax: 1_000,
  /** T158: the daily limit the invite form suggests, lowered to what the pool still has. */
  memberDailyLimitDefault: 20,
  memberNameMaxChars: 60,
  /** Profile photo (T149): a square JPEG made on the device, and its stored size cap. */
  profilePhotoSidePx: 256,
  profilePhotoMaxBytes: 65_536,
  emailMaxChars: 254,
  /** Conversations removed per statement when a member's data is deleted (bounded batches). */
  memberDeleteBatch: 25,
  modelLeaseMs: 120_000,
  providerDeadlineMs: 90_000,
  /** T95b: no response headers within this time = the provider is not answering (busy or stuck). */
  providerHeadersTimeoutMs: 25_000,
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
  /** T151: titled knowledge notes. Only the notes that match a question are sent, within the last two caps. */
  knowledgeMaxNotes: 200,
  knowledgeTitleMaxChars: 120,
  knowledgeBodyMaxChars: 2_000,
  knowledgeTotalMaxChars: 200_000,
  knowledgePerRequest: 20,
  knowledgeBodyMaxBytes: 256 * 1024,
  knowledgeContextNotes: 5,
  knowledgeContextMaxChars: 8_000,
  /** T152: questions from the owner's site bots (children). */
  childQuestionMaxChars: 500,
  childAnswerMaxChars: 4_000,
  childDailyDefault: 30,
  childDailyMax: 200,
  childDeadlineMs: 45_000,
  /** T163 (ADR18): what a child may send with a question, and the paid answer's size. */
  childTurnsMax: 6,
  childTurnMaxChars: 400,
  childFactsMax: 20,
  childFactMaxChars: 400,
  childFactsTotalMaxChars: 6_000,
  childPicksMax: 4,
  childAiMaxOutputTokens: 600,
  childAiDeadlineMs: 20_000,
  childAiMonthlyMaxUsd: 50,
  /** Revision 5 (R29): prompt plus attachment text per turn, in code points. */
  turnInputMaxChars: 32_000,
  attachmentsPerTurn: 3,
  attachmentNameMaxChars: 120,
  attachmentFileMaxBytes: 10 * 1024 * 1024,
  attachmentPdfMaxPages: 200,
  attachmentSheetsMax: 20,
  attachmentRowsPerSheetMax: 5_000,
  /** Zip containers (docx/xlsx) are refused before parsing above these. */
  attachmentZipMaxEntries: 2_000,
  attachmentZipMaxUncompressedBytes: 64 * 1024 * 1024,
  turnBodyMaxBytes: 256 * 1024,
  /** R30: one re-encoded JPEG per turn, longest side and bytes capped on the device. */
  imagesPerTurn: 1,
  imageMaxBytes: 1_572_864,
  imageMaxSidePx: 1_600,
  turnImageBodyMaxBytes: 2_621_440,
} as const;

export const ATTACHMENT_TEXT_MIMES = [
  'text/plain',
  'text/markdown',
  'text/csv',
  'application/pdf',
  'application/vnd.openxmlformats-officedocument.wordprocessingml.document',
  'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet',
] as const;
export type AttachmentTextMime = (typeof ATTACHMENT_TEXT_MIMES)[number];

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

/**
 * Personal Agent limits (docs/04_TRD.md ADR04, ADR06, machine protocol; docs/05_Schema.md
 * revision2). The schema CHECKs carry the per-row bounds; the admission statements in
 * worker/src/repositories/agent/ carry the counted caps.
 */
export const AGENT_LIMITS = {
  maxActiveDevicesPerUser: 3,
  /** Unexpired pending pairing requests across the whole deployment. */
  maxPendingPairings: 3,
  pairingTtlMs: 300_000,
  maxQueuedTasksPerUser: 10,
  maxStoredTasksPerUser: 50,
  maxStepsPerPlan: 12,
  maxModelCallsPerTask: 8,
  maxToolAttemptsPerTask: 12,
  maxActiveMsPerTask: 900_000,
  taskLeaseMs: 60_000,
  approvalTtlMs: 600_000,
  permitTtlMs: 30_000,
  commandMaxChars: 6_000,
  deviceNameMaxChars: 60,
  manifestMaxBytes: 16_384,
  eventPayloadMaxBytes: 8_192,
  eventsBeforeCompaction: 500,
  receiptMaxBytes: 65_536,
  reportMaxBytes: 262_144,
} as const;

/** ADR06 tool registry v1 (schema CHECK on task_steps.tool_id lists the same IDs). */
export const AGENT_TOOL_IDS = [
  'files.list',
  'files.read_text',
  'files.write_new',
  'web.read_public',
  'project.run_recipe',
] as const;
export type AgentToolId = (typeof AGENT_TOOL_IDS)[number];

/** Task statuses that occupy the user's single execution slot. */
export const TASK_OCCUPIED_STATUSES = ['running', 'needs_input', 'paused_budget', 'cancelling'] as const;
export const TASK_WAITING_STATUSES = ['queued', 'waiting_device'] as const;
export const TASK_TERMINAL_STATUSES = ['completed', 'failed', 'cancelled'] as const;
