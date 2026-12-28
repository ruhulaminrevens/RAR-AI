/**
 * Pure L0 Tally XML + Cash Book CSV read-only reconciler and Factory BOM wastage auditor (T169).
 *
 * Hard invariants:
 * - Runtime-agnostic pure TypeScript (zero Node/DOM/Cloudflare/network imports).
 * - Exact integer-paisa (1 BDT = 100 paisa) and integer-milli-unit / basis-point math (zero float drift).
 * - XXE-safe XML parsing: refuses DOCTYPE, ENTITY, ELEMENT, ATTLIST, NOTATION, xml-stylesheet,
 *   SYSTEM/PUBLIC external refs, and any custom entity references before scanning tags.
 * - Normalizes Bengali digits (০–৯) in dates, voucher numbers, quantities, and amounts.
 * - Formula-safe RFC-4180 CSV export neutralizing leading =, +, -, @, tab, and CR.
 * - Strictly read-only, posting locked, zero AI guessing, zero external mutations.
 */

export const TALLY_OFFICE_SCHEMA = 1 as const;
export const TALLY_OFFICE_POLICY = 'rar-office-tally-v1' as const;
export const TALLY_BODY_MAX_BYTES = 512 * 1024;
export const MAX_XML_CHARS = 350_000;
export const MAX_CSV_CHARS = 150_000;
export const MAX_VOUCHERS = 500;
export const MAX_CASHBOOK_ROWS = 500;
export const MAX_BOM_ROWS = 200;
export const MAX_ABS_PAISA = 999_999_999_999; // ~10 billion BDT, safely inside Number.MAX_SAFE_INTEGER
export const DEFAULT_MAX_WASTAGE_BPS = 500; // 5.00%

export const TALLY_SAFETY_BOUNDARY = Object.freeze({
  posting_locked: true,
  read_only: true,
  authorization: false,
  execution: 'NOT_RUN',
  zero_ai_calls: true,
  p3_egress_blocked: true,
  owner_only: true,
} as const);

export type TallySafetyBoundary = typeof TALLY_SAFETY_BOUNDARY;

export interface TallyVoucher {
  voucher_no: string;
  date: string;
  voucher_type: string;
  party: string;
  amount_paisa: number;
  narration: string;
}

export interface CashBookRow {
  row_number: number;
  voucher_no: string;
  date: string;
  party: string;
  amount_paisa: number;
  voucher_type: string;
}

export type ExceptionStatus =
  'matched' | 'tally_only' | 'cashbook_only' | 'amount_mismatch' | 'duplicate_voucher';

export interface ReconciliationException {
  id: string;
  status: ExceptionStatus;
  voucher_no: string;
  date: string;
  party: string;
  tally_paisa: number;
  cashbook_paisa: number;
  variance_paisa: number;
  detail_code:
    | 'EXACT_MATCH'
    | 'MISSING_IN_CASHBOOK'
    | 'MISSING_IN_TALLY'
    | 'AMOUNT_DIFF'
    | 'DUPLICATE_IN_TALLY'
    | 'DUPLICATE_IN_CASHBOOK'
    | 'DUPLICATE_BOTH';
}

export interface ReconciliationSummary {
  tally_count: number;
  cashbook_count: number;
  tally_total_paisa: number;
  cashbook_total_paisa: number;
  net_variance_paisa: number;
  matched_count: number;
  exception_count: number;
  tally_only_count: number;
  cashbook_only_count: number;
  amount_mismatch_count: number;
  duplicate_voucher_count: number;
}

export interface BomAuditInput {
  sku: string;
  material: string;
  unit?: string;
  planned_qty: string | number;
  actual_qty: string | number;
  unit_cost_paisa: number;
  max_wastage_bps?: number;
}

export type BomRowStatus = 'ok' | 'within_tolerance' | 'excess_wastage' | 'under_consumption';

export interface BomAuditRowResult {
  sku: string;
  material: string;
  unit: string;
  planned_milli: number;
  actual_milli: number;
  variance_milli: number;
  wastage_bps: number;
  threshold_bps: number;
  unit_cost_paisa: number;
  planned_cost_paisa: number;
  actual_cost_paisa: number;
  cost_impact_paisa: number;
  status: BomRowStatus;
}

export interface BomWastageResult {
  total_items: number;
  ok_count: number;
  within_tolerance_count: number;
  excess_count: number;
  under_consumption_count: number;
  total_planned_cost_paisa: number;
  total_actual_cost_paisa: number;
  total_wastage_cost_paisa: number;
  rows: BomAuditRowResult[];
}

export interface TallyReconcileInput {
  tally_xml: string;
  cashbook_csv: string;
  bom_rows?: BomAuditInput[];
}

export interface TallySourceBinding {
  tally_xml_sha256: string;
  cashbook_csv_sha256: string;
  bom_sha256: string;
  bundle_sha256: string;
  computed_at: number;
}

export interface TallyReconcileCore {
  schema: typeof TALLY_OFFICE_SCHEMA;
  policy: typeof TALLY_OFFICE_POLICY;
  posting_locked: true;
  read_only: true;
  authorization: false;
  execution: 'NOT_RUN';
  zero_ai_calls: true;
  safety_boundary: TallySafetyBoundary;
  summary: ReconciliationSummary;
  exceptions: ReconciliationException[];
  bom_audit: BomWastageResult;
  exception_csv: string;
}

export interface TallyReconcileResponse extends TallyReconcileCore {
  source_binding: TallySourceBinding;
}

export class TallyValidationError extends Error {
  readonly reason: string;
  constructor(reason: string) {
    super(reason);
    this.name = 'TallyValidationError';
    this.reason = reason;
  }
}

const BANGLA_ZERO = 0x09e6;

/** Converts Bengali digits (০–৯) to ASCII digits (0–9) while preserving all other characters. */
export function normalizeBanglaDigits(raw: string): string {
  let out = '';
  for (let i = 0; i < raw.length; i += 1) {
    const code = raw.charCodeAt(i);
    if (code >= BANGLA_ZERO && code <= BANGLA_ZERO + 9) {
      out += String(code - BANGLA_ZERO);
    } else {
      out += raw[i] ?? '';
    }
  }
  return out;
}

/**
 * Parses a decimal currency amount into exact integer paisa (1 unit = 100 paisa).
 * Strips spaces, commas, ৳/BDT/Tk/Rs/INR markers, normalizes Bengali digits,
 * and rejects scientific notation, >2 decimal digits, non-numeric noise, or overflow.
 */
export function parseAmountToPaisa(raw: string | number): number | null {
  const str = typeof raw === 'number' ? (Number.isFinite(raw) ? raw.toFixed(2) : '') : raw;
  let cleaned = normalizeBanglaDigits(str).trim();
  if (!cleaned) return null;

  // Strip optional currency prefixes/suffixes (৳, BDT, Tk, Tk., Rs, Rs., INR).
  cleaned = cleaned.replace(/^(?:৳|BDT|Tk\.?|Rs\.?|INR)\s*/i, '');
  cleaned = cleaned.replace(/\s*(?:৳|BDT|Tk\.?|Rs\.?|INR)$/i, '');
  cleaned = cleaned.replace(/,/g, '').replace(/\s+/g, '');

  // Support accounting parentheses e.g. "(1250.50)" -> "-1250.50".
  if (cleaned.startsWith('(') && cleaned.endsWith(')')) {
    cleaned = `-${cleaned.slice(1, -1)}`;
  }

  const match = /^([+-]?)(\d+)(?:\.(\d{1,2}))?$/.exec(cleaned);
  if (!match) return null;

  const sign = match[1] === '-' ? -1 : 1;
  const wholeStr = match[2] ?? '0';
  const fracRaw = match[3] ?? '';
  const fracStr = fracRaw.padEnd(2, '0');

  if (wholeStr.length > 10) return null;
  const whole = Number(wholeStr);
  const frac = Number(fracStr);
  const absPaisa = whole * 100 + frac;
  if (!Number.isSafeInteger(absPaisa) || absPaisa > MAX_ABS_PAISA) return null;
  const signed = sign * absPaisa;
  return signed === 0 ? 0 : signed;
}

/** Formats integer paisa as an exact two-decimal string (e.g. 125050 -> "1250.50"). */
export function formatPaisa(paisa: number): string {
  const safe = Math.trunc(paisa);
  const sign = safe < 0 ? '-' : '';
  const abs = Math.abs(safe);
  const whole = Math.floor(abs / 100);
  const frac = String(abs % 100).padStart(2, '0');
  return `${sign}${whole}.${frac}`;
}

/** Parses up to 3 decimal places into integer milli-units (1 unit = 1000 milli-units). */
export function parseQtyToMilli(raw: string | number): number | null {
  const str = typeof raw === 'number' ? (Number.isFinite(raw) ? String(raw) : '') : raw;
  const cleaned = normalizeBanglaDigits(str).trim().replace(/,/g, '');
  const match = /^(\d+)(?:\.(\d{1,3}))?$/.exec(cleaned);
  if (!match) return null;
  const wholeStr = match[1] ?? '0';
  const fracStr = (match[2] ?? '').padEnd(3, '0');
  if (wholeStr.length > 9) return null;
  const milli = Number(wholeStr) * 1000 + Number(fracStr);
  if (!Number.isSafeInteger(milli)) return null;
  return milli;
}

/** Neutralizes spreadsheet formula injection per OWASP guidance and RFC-4180 quotes if needed. */
export function escapeCsvFormulaCell(raw: string): string {
  const normalized = raw.replace(/\r\n/g, '\n');
  const trimmedStart = normalized.replace(/^[ \u00a0]+/, '');
  const dangerous =
    /^[\t\r=+\-@]/.test(normalized) || (trimmedStart.length > 0 && /^[=+\-@]/.test(trimmedStart));
  const safe = dangerous ? `'${normalized}` : normalized;
  if (/[",\n\r]/.test(safe)) {
    return `"${safe.replace(/"/g, '""')}"`;
  }
  return safe;
}

/** Builds a formula-safe RFC-4180 CSV document with CRLF line endings. */
export function toFormulaSafeCsv(headers: readonly string[], rows: readonly (readonly string[])[]): string {
  const lines: string[] = [headers.map((h) => escapeCsvFormulaCell(h)).join(',')];
  for (const row of rows) {
    lines.push(row.map((cell) => escapeCsvFormulaCell(cell)).join(','));
  }
  return lines.join('\r\n');
}

const STANDARD_XML_ENTITIES = new Set(['amp', 'lt', 'gt', 'quot', 'apos']);

const UNSAFE_XML_PATTERNS: readonly RegExp[] = [
  /<!\s*DOCTYPE\b/i,
  /<!\s*ENTITY\b/i,
  /<!\s*ELEMENT\b/i,
  /<!\s*ATTLIST\b/i,
  /<!\s*NOTATION\b/i,
  /<\?\s*xml-stylesheet\b/i,
  /\bSYSTEM\s+["']/i,
  /\bPUBLIC\s+["']/i,
];

/** Throws TallyValidationError on any XXE/DTD/external-entity construct. */
export function assertSafeXml(xml: string): void {
  if (xml.length > MAX_XML_CHARS) {
    throw new TallyValidationError('XML_TOO_LARGE');
  }
  if (xml.includes('\0')) {
    throw new TallyValidationError('XML_NULL_BYTE');
  }
  for (const pattern of UNSAFE_XML_PATTERNS) {
    if (pattern.test(xml)) {
      throw new TallyValidationError('XML_UNSAFE_DTD');
    }
  }
  // Reject non-standard named entities (e.g. &xxe;) while allowing amp/lt/gt/quot/apos and numeric refs.
  const entityRe = /&([a-zA-Z_][\w.-]*);/g;
  for (const match of xml.matchAll(entityRe)) {
    const name = match[1] ?? '';
    if (!STANDARD_XML_ENTITIES.has(name)) {
      throw new TallyValidationError('XML_UNSAFE_ENTITY');
    }
  }
}

function decodeXmlEntities(text: string): string {
  return text
    .replace(/&#x([0-9a-fA-F]+);/g, (_m, hex: string) => {
      const cp = Number.parseInt(hex, 16);
      return Number.isFinite(cp) && cp > 0 && cp <= 0x10ffff ? String.fromCodePoint(cp) : '';
    })
    .replace(/&#(\d+);/g, (_m, dec: string) => {
      const cp = Number.parseInt(dec, 10);
      return Number.isFinite(cp) && cp > 0 && cp <= 0x10ffff ? String.fromCodePoint(cp) : '';
    })
    .replace(/&lt;/g, '<')
    .replace(/&gt;/g, '>')
    .replace(/&quot;/g, '"')
    .replace(/&apos;/g, "'")
    .replace(/&amp;/g, '&');
}

function normalizeDate(raw: string): string {
  const s = normalizeBanglaDigits(raw).trim();
  if (/^\d{8}$/.test(s)) {
    return `${s.slice(0, 4)}-${s.slice(4, 6)}-${s.slice(6, 8)}`;
  }
  const iso = /^(\d{4})[-/](\d{1,2})[-/](\d{1,2})$/.exec(s);
  if (iso) {
    return `${iso[1]}-${(iso[2] ?? '').padStart(2, '0')}-${(iso[3] ?? '').padStart(2, '0')}`;
  }
  const dmy = /^(\d{1,2})[-/](\d{1,2})[-/](\d{4})$/.exec(s);
  if (dmy) {
    return `${dmy[3]}-${(dmy[2] ?? '').padStart(2, '0')}-${(dmy[1] ?? '').padStart(2, '0')}`;
  }
  return s;
}

function normalizeVoucherNo(raw: string): string {
  return normalizeBanglaDigits(raw).trim().toUpperCase().replace(/\s+/g, '');
}

function readXmlTag(block: string, tagName: string): string {
  const re = new RegExp(`<${tagName}(?:\\s[^>]*)?>([\\s\\S]*?)<\\/${tagName}>`, 'i');
  const match = re.exec(block);
  return match ? decodeXmlEntities((match[1] ?? '').trim()) : '';
}

function readAllXmlTags(block: string, tagName: string): string[] {
  const re = new RegExp(`<${tagName}(?:\\s[^>]*)?>([\\s\\S]*?)<\\/${tagName}>`, 'gi');
  const out: string[] = [];
  for (const m of block.matchAll(re)) {
    out.push(decodeXmlEntities((m[1] ?? '').trim()));
  }
  return out;
}

function stripXmlComments(xml: string): string {
  let current = xml;
  for (;;) {
    const start = current.indexOf('<!--');
    if (start === -1) return current;
    const end = current.indexOf('-->', start + 4);
    if (end === -1) throw new TallyValidationError('XML_UNCLOSED_COMMENT');
    current = current.slice(0, start) + current.slice(end + 3);
  }
}

/** Parses Tally XML <VOUCHER> blocks safely into exact integer-paisa records. */
export function parseTallyVouchers(xml: string): TallyVoucher[] {
  const trimmed = xml.replace(/^\uFEFF/, '').trim();
  if (!trimmed) return [];
  assertSafeXml(trimmed);

  // Strip XML comments iteratively after DTD checks (avoids nested/split comment tricks).
  const withoutComments = stripXmlComments(trimmed);
  const voucherRe = /<VOUCHER(?:\s[^>]*)?>([\s\S]*?)<\/VOUCHER>/gi;
  const vouchers: TallyVoucher[] = [];

  for (const match of withoutComments.matchAll(voucherRe)) {
    if (vouchers.length >= MAX_VOUCHERS) {
      throw new TallyValidationError('TOO_MANY_VOUCHERS');
    }
    const block = match[1] ?? '';
    const rawVoucherNo = readXmlTag(block, 'VOUCHERNUMBER');
    const voucherNo = normalizeVoucherNo(rawVoucherNo);
    if (!voucherNo) {
      throw new TallyValidationError('VOUCHER_NUMBER_MISSING');
    }
    const date = normalizeDate(readXmlTag(block, 'DATE'));
    const voucherType = readXmlTag(block, 'VOUCHERTYPENAME') || readXmlTag(block, 'VCHTYPE') || 'Voucher';
    const party =
      readXmlTag(block, 'PARTYLEDGERNAME') ||
      readXmlTag(block, 'PARTYNAME') ||
      readXmlTag(block, 'LEDGERNAME') ||
      '';
    const narration = readXmlTag(block, 'NARRATION');

    const rawAmounts = readAllXmlTags(block, 'AMOUNT');
    if (rawAmounts.length === 0) {
      throw new TallyValidationError('VOUCHER_AMOUNT_MISSING');
    }
    const parsedAmounts: number[] = [];
    for (const rawAmt of rawAmounts) {
      const paisa = parseAmountToPaisa(rawAmt);
      if (paisa === null) {
        throw new TallyValidationError('VOUCHER_AMOUNT_INVALID');
      }
      parsedAmounts.push(paisa);
    }

    // Standard Tally double-entry lists both negative debit and positive credit lines summing to 0.
    // Use the sum of positive entries when present; otherwise the absolute sum of negative entries.
    const positiveSum = parsedAmounts.filter((a) => a > 0).reduce((acc, a) => acc + a, 0);
    const negativeAbsSum = parsedAmounts.filter((a) => a < 0).reduce((acc, a) => acc + Math.abs(a), 0);
    const amountPaisa = positiveSum > 0 ? positiveSum : negativeAbsSum;
    if (!Number.isSafeInteger(amountPaisa) || amountPaisa > MAX_ABS_PAISA) {
      throw new TallyValidationError('VOUCHER_AMOUNT_OVERFLOW');
    }

    vouchers.push({
      voucher_no: voucherNo,
      date,
      voucher_type: voucherType,
      party,
      amount_paisa: amountPaisa,
      narration,
    });
  }

  // If non-empty XML had no <VOUCHER> elements, ensure it at least looks like XML rather than arbitrary garbage.
  if (vouchers.length === 0 && !/<[A-Za-z_][\w.:-]*[\s>/]/.test(withoutComments)) {
    throw new TallyValidationError('XML_MALFORMED');
  }

  return vouchers;
}

/** Parses RFC-4180 CSV into rows of string cells. Throws on unclosed quotes. */
function parseCsvMatrix(csv: string): string[][] {
  const text = csv.replace(/^\uFEFF/, '');
  const rows: string[][] = [];
  let row: string[] = [];
  let field = '';
  let inQuotes = false;
  let fieldStarted = false;

  for (let i = 0; i < text.length; i += 1) {
    const ch = text[i] ?? '';
    if (inQuotes) {
      if (ch === '"') {
        if (text[i + 1] === '"') {
          field += '"';
          i += 1;
        } else {
          inQuotes = false;
        }
      } else {
        field += ch;
      }
    } else if (ch === '"' && !fieldStarted) {
      inQuotes = true;
      fieldStarted = true;
    } else if (ch === ',') {
      row.push(field);
      field = '';
      fieldStarted = false;
    } else if (ch === '\r' || ch === '\n') {
      if (ch === '\r' && text[i + 1] === '\n') i += 1;
      row.push(field);
      if (row.some((cell) => cell.trim() !== '')) {
        rows.push(row);
      }
      row = [];
      field = '';
      fieldStarted = false;
    } else {
      field += ch;
      fieldStarted = true;
    }
  }

  if (inQuotes) {
    throw new TallyValidationError('CSV_UNCLOSED_QUOTE');
  }

  if (field !== '' || row.length > 0) {
    row.push(field);
    if (row.some((cell) => cell.trim() !== '')) {
      rows.push(row);
    }
  }

  return rows;
}

function findHeaderIndex(headers: readonly string[], aliases: readonly string[]): number {
  const lowered = headers.map((h) =>
    h
      .trim()
      .toLowerCase()
      .replace(/[\s_-]+/g, ''),
  );
  for (const alias of aliases) {
    const idx = lowered.indexOf(alias);
    if (idx !== -1) return idx;
  }
  return -1;
}

/** Parses Cash Book CSV (English or Bengali headers & digits) into exact integer-paisa rows. */
export function parseCashBookCsv(csv: string): CashBookRow[] {
  if (csv.length > MAX_CSV_CHARS) {
    throw new TallyValidationError('CSV_TOO_LARGE');
  }
  const trimmed = csv.replace(/^\uFEFF/, '').trim();
  if (!trimmed) return [];

  const matrix = parseCsvMatrix(trimmed);
  if (matrix.length < 2) {
    throw new TallyValidationError('CSV_MISSING_ROWS');
  }
  const headerRow = matrix[0] ?? [];

  const voucherIdx = findHeaderIndex(headerRow, [
    'voucherno',
    'vouchernumber',
    'voucher',
    'vchno',
    'ref',
    'reference',
    'ভাউচার',
    'ভাউচারনং',
  ]);
  const dateIdx = findHeaderIndex(headerRow, ['date', 'vchdate', 'txndate', 'তারিখ']);
  const partyIdx = findHeaderIndex(headerRow, [
    'party',
    'partyname',
    'ledger',
    'particulars',
    'description',
    'পার্টি',
    'বিবরণ',
  ]);
  const amountIdx = findHeaderIndex(headerRow, ['amount', 'total', 'bdt', 'taka', 'টাকা', 'পরিমাণ']);
  const debitIdx = findHeaderIndex(headerRow, ['debit', 'dr', 'জমা', 'ডেবিট']);
  const creditIdx = findHeaderIndex(headerRow, ['credit', 'cr', 'খরচ', 'ক্রেডিট']);
  const typeIdx = findHeaderIndex(headerRow, ['type', 'vouchertype', 'ধরন']);

  if (voucherIdx === -1) {
    throw new TallyValidationError('CSV_MISSING_VOUCHER_COLUMN');
  }
  if (amountIdx === -1 && debitIdx === -1 && creditIdx === -1) {
    throw new TallyValidationError('CSV_MISSING_AMOUNT_COLUMN');
  }

  const rows: CashBookRow[] = [];
  for (let r = 1; r < matrix.length; r += 1) {
    if (rows.length >= MAX_CASHBOOK_ROWS) {
      throw new TallyValidationError('TOO_MANY_CASHBOOK_ROWS');
    }
    const cols = matrix[r] ?? [];
    const voucherNo = normalizeVoucherNo(cols[voucherIdx] ?? '');
    if (!voucherNo) {
      throw new TallyValidationError('CSV_VOUCHER_MISSING');
    }

    let amountPaisa: number | null;
    if (amountIdx !== -1) {
      amountPaisa = parseAmountToPaisa(cols[amountIdx] ?? '');
      if (amountPaisa !== null) amountPaisa = Math.abs(amountPaisa);
    } else {
      const drRaw = (cols[debitIdx] ?? '').trim();
      const crRaw = (cols[creditIdx] ?? '').trim();
      const dr = drRaw ? parseAmountToPaisa(drRaw) : 0;
      const cr = crRaw ? parseAmountToPaisa(crRaw) : 0;
      if (dr === null || cr === null) {
        throw new TallyValidationError('CSV_AMOUNT_INVALID');
      }
      amountPaisa = Math.abs(dr) > 0 ? Math.abs(dr) : Math.abs(cr);
    }

    if (amountPaisa === null) {
      throw new TallyValidationError('CSV_AMOUNT_INVALID');
    }

    rows.push({
      row_number: r + 1,
      voucher_no: voucherNo,
      date: dateIdx !== -1 ? normalizeDate(cols[dateIdx] ?? '') : '',
      party: partyIdx !== -1 ? (cols[partyIdx] ?? '').trim() : '',
      amount_paisa: amountPaisa,
      voucher_type: typeIdx !== -1 ? (cols[typeIdx] ?? '').trim() : '',
    });
  }

  return rows;
}

/** Exact integer-rounded BigInt division (round half away from zero). */
function divRoundBigInt(numerator: bigint, denominator: bigint): number {
  if (denominator <= 0n) return 0;
  const sign = numerator < 0n ? -1n : 1n;
  const absNum = numerator < 0n ? -numerator : numerator;
  const quotient = (absNum + denominator / 2n) / denominator;
  return Number(sign * quotient);
}

/** Pure L0 Factory BOM wastage auditor using integer milli-units, basis points, and integer paisa. */
export function auditFactoryBom(inputs: readonly BomAuditInput[]): BomWastageResult {
  if (inputs.length > MAX_BOM_ROWS) {
    throw new TallyValidationError('TOO_MANY_BOM_ROWS');
  }

  const rows: BomAuditRowResult[] = [];
  let okCount = 0;
  let withinToleranceCount = 0;
  let excessCount = 0;
  let underConsumptionCount = 0;
  let totalPlannedCost = 0;
  let totalActualCost = 0;
  let totalWastageCost = 0;

  for (const item of inputs) {
    const sku = item.sku.trim();
    const material = item.material.trim();
    const unit = (item.unit ?? 'kg').trim() || 'kg';
    if (!sku || !material) {
      throw new TallyValidationError('BOM_ITEM_INVALID');
    }
    const plannedMilli = parseQtyToMilli(item.planned_qty);
    const actualMilli = parseQtyToMilli(item.actual_qty);
    if (plannedMilli === null || actualMilli === null || plannedMilli <= 0) {
      throw new TallyValidationError('BOM_QTY_INVALID');
    }
    if (
      !Number.isSafeInteger(item.unit_cost_paisa) ||
      item.unit_cost_paisa < 0 ||
      item.unit_cost_paisa > MAX_ABS_PAISA
    ) {
      throw new TallyValidationError('BOM_COST_INVALID');
    }
    const thresholdBps = item.max_wastage_bps ?? DEFAULT_MAX_WASTAGE_BPS;
    if (!Number.isSafeInteger(thresholdBps) || thresholdBps < 0 || thresholdBps > 10_000) {
      throw new TallyValidationError('BOM_THRESHOLD_INVALID');
    }

    const varianceMilli = actualMilli - plannedMilli;
    const wastageBps =
      varianceMilli > 0 ? divRoundBigInt(BigInt(varianceMilli) * 10_000n, BigInt(plannedMilli)) : 0;

    const plannedCostPaisa = divRoundBigInt(BigInt(plannedMilli) * BigInt(item.unit_cost_paisa), 1000n);
    const actualCostPaisa = divRoundBigInt(BigInt(actualMilli) * BigInt(item.unit_cost_paisa), 1000n);
    const costImpactPaisa = actualCostPaisa - plannedCostPaisa;

    let status: BomRowStatus;
    if (varianceMilli === 0) {
      status = 'ok';
      okCount += 1;
    } else if (varianceMilli < 0) {
      status = 'under_consumption';
      underConsumptionCount += 1;
    } else if (wastageBps <= thresholdBps) {
      status = 'within_tolerance';
      withinToleranceCount += 1;
    } else {
      status = 'excess_wastage';
      excessCount += 1;
    }

    totalPlannedCost += plannedCostPaisa;
    totalActualCost += actualCostPaisa;
    if (costImpactPaisa > 0) totalWastageCost += costImpactPaisa;

    rows.push({
      sku,
      material,
      unit,
      planned_milli: plannedMilli,
      actual_milli: actualMilli,
      variance_milli: varianceMilli,
      wastage_bps: wastageBps,
      threshold_bps: thresholdBps,
      unit_cost_paisa: item.unit_cost_paisa,
      planned_cost_paisa: plannedCostPaisa,
      actual_cost_paisa: actualCostPaisa,
      cost_impact_paisa: costImpactPaisa,
      status,
    });
  }

  return {
    total_items: rows.length,
    ok_count: okCount,
    within_tolerance_count: withinToleranceCount,
    excess_count: excessCount,
    under_consumption_count: underConsumptionCount,
    total_planned_cost_paisa: totalPlannedCost,
    total_actual_cost_paisa: totalActualCost,
    total_wastage_cost_paisa: totalWastageCost,
    rows,
  };
}

/** Pure L0 Tally XML + Cash Book CSV reconciliation + Factory BOM audit + formula-safe CSV export. */
export function reconcileTallyAndCashBook(input: TallyReconcileInput): TallyReconcileCore {
  const vouchers = parseTallyVouchers(input.tally_xml);
  const cashRows = parseCashBookCsv(input.cashbook_csv);
  const bomAudit = auditFactoryBom(input.bom_rows ?? []);

  const tallyByVoucher = new Map<string, TallyVoucher[]>();
  let tallyTotalPaisa = 0;
  for (const v of vouchers) {
    tallyTotalPaisa += v.amount_paisa;
    const list = tallyByVoucher.get(v.voucher_no) ?? [];
    list.push(v);
    tallyByVoucher.set(v.voucher_no, list);
  }

  const cashByVoucher = new Map<string, CashBookRow[]>();
  let cashbookTotalPaisa = 0;
  for (const c of cashRows) {
    cashbookTotalPaisa += c.amount_paisa;
    const list = cashByVoucher.get(c.voucher_no) ?? [];
    list.push(c);
    cashByVoucher.set(c.voucher_no, list);
  }

  const allVoucherNos = [...new Set([...tallyByVoucher.keys(), ...cashByVoucher.keys()])].sort();

  const exceptions: ReconciliationException[] = [];
  let matchedCount = 0;
  let tallyOnlyCount = 0;
  let cashbookOnlyCount = 0;
  let amountMismatchCount = 0;
  let duplicateVoucherCount = 0;

  for (const vno of allVoucherNos) {
    const tList = tallyByVoucher.get(vno) ?? [];
    const cList = cashByVoucher.get(vno) ?? [];
    const tSum = tList.reduce((acc, x) => acc + x.amount_paisa, 0);
    const cSum = cList.reduce((acc, x) => acc + x.amount_paisa, 0);
    const variance = tSum - cSum;
    const date = tList[0]?.date || cList[0]?.date || '';
    const party = tList[0]?.party || cList[0]?.party || '';

    if (tList.length > 1 || cList.length > 1) {
      duplicateVoucherCount += 1;
      const detailCode =
        tList.length > 1 && cList.length > 1
          ? 'DUPLICATE_BOTH'
          : tList.length > 1
            ? 'DUPLICATE_IN_TALLY'
            : 'DUPLICATE_IN_CASHBOOK';
      exceptions.push({
        id: `dup:${vno}`,
        status: 'duplicate_voucher',
        voucher_no: vno,
        date,
        party,
        tally_paisa: tSum,
        cashbook_paisa: cSum,
        variance_paisa: variance,
        detail_code: detailCode,
      });
    } else if (tList.length === 1 && cList.length === 0) {
      tallyOnlyCount += 1;
      exceptions.push({
        id: `to:${vno}`,
        status: 'tally_only',
        voucher_no: vno,
        date,
        party,
        tally_paisa: tSum,
        cashbook_paisa: 0,
        variance_paisa: tSum,
        detail_code: 'MISSING_IN_CASHBOOK',
      });
    } else if (tList.length === 0 && cList.length === 1) {
      cashbookOnlyCount += 1;
      exceptions.push({
        id: `co:${vno}`,
        status: 'cashbook_only',
        voucher_no: vno,
        date,
        party,
        tally_paisa: 0,
        cashbook_paisa: cSum,
        variance_paisa: -cSum,
        detail_code: 'MISSING_IN_TALLY',
      });
    } else if (tSum !== cSum) {
      amountMismatchCount += 1;
      exceptions.push({
        id: `mm:${vno}`,
        status: 'amount_mismatch',
        voucher_no: vno,
        date,
        party,
        tally_paisa: tSum,
        cashbook_paisa: cSum,
        variance_paisa: variance,
        detail_code: 'AMOUNT_DIFF',
      });
    } else {
      matchedCount += 1;
      exceptions.push({
        id: `ok:${vno}`,
        status: 'matched',
        voucher_no: vno,
        date,
        party,
        tally_paisa: tSum,
        cashbook_paisa: cSum,
        variance_paisa: 0,
        detail_code: 'EXACT_MATCH',
      });
    }
  }

  const exceptionCount = tallyOnlyCount + cashbookOnlyCount + amountMismatchCount + duplicateVoucherCount;

  const summary: ReconciliationSummary = {
    tally_count: vouchers.length,
    cashbook_count: cashRows.length,
    tally_total_paisa: tallyTotalPaisa,
    cashbook_total_paisa: cashbookTotalPaisa,
    net_variance_paisa: tallyTotalPaisa - cashbookTotalPaisa,
    matched_count: matchedCount,
    exception_count: exceptionCount,
    tally_only_count: tallyOnlyCount,
    cashbook_only_count: cashbookOnlyCount,
    amount_mismatch_count: amountMismatchCount,
    duplicate_voucher_count: duplicateVoucherCount,
  };

  const csvRows = exceptions.map((ex) => [
    ex.voucher_no,
    ex.date,
    ex.party,
    ex.status,
    formatPaisa(ex.tally_paisa),
    formatPaisa(ex.cashbook_paisa),
    formatPaisa(ex.variance_paisa),
    ex.detail_code,
  ]);
  const exceptionCsv = toFormulaSafeCsv(
    ['voucher_no', 'date', 'party', 'status', 'tally_bdt', 'cashbook_bdt', 'variance_bdt', 'detail_code'],
    csvRows,
  );

  return {
    schema: TALLY_OFFICE_SCHEMA,
    policy: TALLY_OFFICE_POLICY,
    posting_locked: true,
    read_only: true,
    authorization: false,
    execution: 'NOT_RUN',
    zero_ai_calls: true,
    safety_boundary: TALLY_SAFETY_BOUNDARY,
    summary,
    exceptions,
    bom_audit: bomAudit,
    exception_csv: exceptionCsv,
  };
}

const ALLOWED_REQUEST_KEYS = new Set(['tally_xml', 'cashbook_csv', 'bom_rows']);
const ALLOWED_BOM_KEYS = new Set([
  'sku',
  'material',
  'unit',
  'planned_qty',
  'actual_qty',
  'unit_cost_paisa',
  'max_wastage_bps',
]);

function isPlainObject(v: unknown): v is Record<string, unknown> {
  return typeof v === 'object' && v !== null && !Array.isArray(v);
}

/** Validates the JSON request body shape for POST /api/v1/admin/office/tally-reconcile. */
export function validateTallyReconcileRequest(raw: unknown): TallyReconcileInput | null {
  if (!isPlainObject(raw)) return null;
  for (const key of Object.keys(raw)) {
    if (!ALLOWED_REQUEST_KEYS.has(key)) return null;
  }
  const tallyXml = raw['tally_xml'];
  const cashbookCsv = raw['cashbook_csv'];
  if (typeof tallyXml !== 'string' || typeof cashbookCsv !== 'string') return null;
  if (tallyXml.length > MAX_XML_CHARS || cashbookCsv.length > MAX_CSV_CHARS) return null;
  if (!tallyXml.trim() && !cashbookCsv.trim()) return null;

  const rawBom = raw['bom_rows'];
  let bomRows: BomAuditInput[] | undefined;
  if (rawBom !== undefined) {
    if (!Array.isArray(rawBom) || rawBom.length > MAX_BOM_ROWS) return null;
    bomRows = [];
    for (const item of rawBom) {
      if (!isPlainObject(item)) return null;
      for (const k of Object.keys(item)) {
        if (!ALLOWED_BOM_KEYS.has(k)) return null;
      }
      const sku = item['sku'];
      const material = item['material'];
      const unit = item['unit'];
      const planned = item['planned_qty'];
      const actual = item['actual_qty'];
      const unitCost = item['unit_cost_paisa'];
      const maxWastage = item['max_wastage_bps'];
      if (typeof sku !== 'string' || sku.length > 80) return null;
      if (typeof material !== 'string' || material.length > 120) return null;
      if (unit !== undefined && (typeof unit !== 'string' || unit.length > 24)) return null;
      if (typeof planned !== 'string' && typeof planned !== 'number') return null;
      if (typeof actual !== 'string' && typeof actual !== 'number') return null;
      if (typeof unitCost !== 'number' || !Number.isSafeInteger(unitCost) || unitCost < 0) return null;
      if (maxWastage !== undefined && (typeof maxWastage !== 'number' || !Number.isSafeInteger(maxWastage))) {
        return null;
      }
      bomRows.push({
        sku,
        material,
        planned_qty: planned,
        actual_qty: actual,
        unit_cost_paisa: unitCost,
        ...(unit !== undefined ? { unit } : {}),
        ...(maxWastage !== undefined ? { max_wastage_bps: maxWastage } : {}),
      });
    }
  }

  return {
    tally_xml: tallyXml,
    cashbook_csv: cashbookCsv,
    ...(bomRows !== undefined ? { bom_rows: bomRows } : {}),
  };
}

/** Collects all user-provided strings from a validated request for P3 secret scanning. */
export function collectTallyRequestTexts(input: TallyReconcileInput): string[] {
  const texts: string[] = [input.tally_xml, input.cashbook_csv];
  if (input.bom_rows) {
    for (const row of input.bom_rows) {
      texts.push(row.sku, row.material);
      if (row.unit) texts.push(row.unit);
      if (typeof row.planned_qty === 'string') texts.push(row.planned_qty);
      if (typeof row.actual_qty === 'string') texts.push(row.actual_qty);
    }
  }
  return texts;
}

/** 100% synthetic demo dataset for owner testing (no real accounts, customers, or secrets). */
export const SYNTHETIC_OFFICE_DEMO: Readonly<Required<TallyReconcileInput>> = Object.freeze({
  tally_xml: [
    '<ENVELOPE>',
    '  <BODY>',
    '    <IMPORTDATA>',
    '      <REQUESTDATA>',
    '        <TALLYMESSAGE>',
    '          <VOUCHER VCHTYPE="Receipt">',
    '            <DATE>20261226</DATE>',
    '            <VOUCHERTYPENAME>Receipt</VOUCHERTYPENAME>',
    '            <VOUCHERNUMBER>RC-1001</VOUCHERNUMBER>',
    '            <PARTYLEDGERNAME>Demo Retail Hub Dhaka</PARTYLEDGERNAME>',
    '            <NARRATION>Synthetic showroom collection</NARRATION>',
    '            <ALLLEDGERENTRIES.LIST><AMOUNT>-45250.50</AMOUNT></ALLLEDGERENTRIES.LIST>',
    '            <ALLLEDGERENTRIES.LIST><AMOUNT>45250.50</AMOUNT></ALLLEDGERENTRIES.LIST>',
    '          </VOUCHER>',
    '          <VOUCHER VCHTYPE="Payment">',
    '            <DATE>20261226</DATE>',
    '            <VOUCHERTYPENAME>Payment</VOUCHERTYPENAME>',
    '            <VOUCHERNUMBER>PM-1002</VOUCHERNUMBER>',
    '            <PARTYLEDGERNAME>Demo Packaging Supply</PARTYLEDGERNAME>',
    '            <NARRATION>Synthetic carton purchase</NARRATION>',
    '            <ALLLEDGERENTRIES.LIST><AMOUNT>-18750.00</AMOUNT></ALLLEDGERENTRIES.LIST>',
    '            <ALLLEDGERENTRIES.LIST><AMOUNT>18750.00</AMOUNT></ALLLEDGERENTRIES.LIST>',
    '          </VOUCHER>',
    '          <VOUCHER VCHTYPE="Payment">',
    '            <DATE>20261227</DATE>',
    '            <VOUCHERTYPENAME>Payment</VOUCHERTYPENAME>',
    '            <VOUCHERNUMBER>PM-1003</VOUCHERNUMBER>',
    '            <PARTYLEDGERNAME>Demo Fragrance Raw Ltd</PARTYLEDGERNAME>',
    '            <NARRATION>Synthetic essential oil batch</NARRATION>',
    '            <ALLLEDGERENTRIES.LIST><AMOUNT>-32400.75</AMOUNT></ALLLEDGERENTRIES.LIST>',
    '            <ALLLEDGERENTRIES.LIST><AMOUNT>32400.75</AMOUNT></ALLLEDGERENTRIES.LIST>',
    '          </VOUCHER>',
    '          <VOUCHER VCHTYPE="Journal">',
    '            <DATE>20261227</DATE>',
    '            <VOUCHERTYPENAME>Journal</VOUCHERTYPENAME>',
    '            <VOUCHERNUMBER>JR-1004</VOUCHERNUMBER>',
    '            <PARTYLEDGERNAME>Demo Utility Reserve</PARTYLEDGERNAME>',
    '            <NARRATION>Synthetic factory electricity accrual</NARRATION>',
    '            <ALLLEDGERENTRIES.LIST><AMOUNT>-9500.00</AMOUNT></ALLLEDGERENTRIES.LIST>',
    '            <ALLLEDGERENTRIES.LIST><AMOUNT>9500.00</AMOUNT></ALLLEDGERENTRIES.LIST>',
    '          </VOUCHER>',
    '        </TALLYMESSAGE>',
    '      </REQUESTDATA>',
    '    </IMPORTDATA>',
    '  </BODY>',
    '</ENVELOPE>',
  ].join('\n'),
  cashbook_csv: [
    'তারিখ,ভাউচার নং,পার্টি,টাকা,ধরন',
    '২০২৬-১২-২৬,RC-১০০১,Demo Retail Hub Dhaka,৳৪৫২৫০.৫০,Receipt',
    '২০২৬-১২-২৬,PM-১০০২,Demo Packaging Supply,৳১৮৭৫০.০০,Payment',
    '২০২৬-১২-২৭,PM-১০০৩,Demo Fragrance Raw Ltd,৳৩২১০০.৭৫,Payment',
    '২০২৬-১২-২৭,CB-১০০৫,Demo Local Courier,৳২৮৫০.০০,Payment',
  ].join('\n'),
  bom_rows: [
    {
      sku: 'SKU-DEMO-01',
      material: 'Synthetic Base Powder',
      unit: 'kg',
      planned_qty: '100.000',
      actual_qty: '100.000',
      unit_cost_paisa: 42_000,
      max_wastage_bps: 300,
    },
    {
      sku: 'SKU-DEMO-02',
      material: 'Synthetic Bottle 50ml',
      unit: 'pcs',
      planned_qty: '500',
      actual_qty: '515',
      unit_cost_paisa: 3_500,
      max_wastage_bps: 400,
    },
    {
      sku: 'SKU-DEMO-03',
      material: 'Synthetic Aroma Blend',
      unit: 'ltr',
      planned_qty: '20.000',
      actual_qty: '22.400',
      unit_cost_paisa: 185_000,
      max_wastage_bps: 500,
    },
  ],
});
