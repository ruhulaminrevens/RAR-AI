import { describe, expect, it } from 'vitest';
import {
  assertSafeXml,
  auditFactoryBom,
  escapeCsvFormulaCell,
  formatPaisa,
  normalizeBanglaDigits,
  parseAmountToPaisa,
  parseCashBookCsv,
  parseTallyVouchers,
  reconcileTallyAndCashBook,
  SYNTHETIC_OFFICE_DEMO,
  TALLY_SAFETY_BOUNDARY,
  TallyValidationError,
  toFormulaSafeCsv,
  validateTallyReconcileRequest,
} from '../../shared/office/tallyBridge';

describe('Tally Office OS pure L0 bridge (T169)', () => {
  it('normalizes Bengali digits and parses exact integer paisa without float drift', () => {
    expect(normalizeBanglaDigits('২০২৬-১২-২৭ ৳৪৫,২৫০.৫০')).toBe('2026-12-27 ৳45,250.50');
    expect(parseAmountToPaisa('0.10')).toBe(10);
    expect(parseAmountToPaisa('0.20')).toBe(20);
    expect((parseAmountToPaisa('0.10') ?? 0) + (parseAmountToPaisa('0.20') ?? 0)).toBe(30);
    expect(formatPaisa(30)).toBe('0.30');
    expect(parseAmountToPaisa('৳৪৫,২৫০.৫০')).toBe(4_525_050);
    expect(parseAmountToPaisa('(120.75)')).toBe(-12_075);
    expect(formatPaisa(-12_075)).toBe('-120.75');
    expect(parseAmountToPaisa('1e5')).toBeNull();
    expect(parseAmountToPaisa('12.345')).toBeNull();
    expect(parseAmountToPaisa('not-a-number')).toBeNull();
  });

  it('rejects XXE, DTD, custom entities, and xml-stylesheet constructs', () => {
    const payloads = [
      '<!DOCTYPE foo [<!ENTITY xxe SYSTEM "file:///etc/passwd">]><VOUCHER/>',
      '<?xml-stylesheet type="text/xsl" href="https://evil.example/a.xsl"?><ENVELOPE/>',
      '<ENVELOPE><VOUCHER><PARTYLEDGERNAME>&xxe;</PARTYLEDGERNAME></VOUCHER></ENVELOPE>',
      '<ENVELOPE><!ELEMENT foo ANY></ENVELOPE>',
    ];
    for (const xml of payloads) {
      expect(() => assertSafeXml(xml)).toThrow(TallyValidationError);
      expect(() => parseTallyVouchers(xml)).toThrow(TallyValidationError);
    }
  });

  it('parses double-entry Tally XML vouchers and Bengali Cash Book CSV deterministically', () => {
    const vouchers = parseTallyVouchers(SYNTHETIC_OFFICE_DEMO.tally_xml);
    expect(vouchers).toHaveLength(4);
    expect(vouchers[0]).toMatchObject({
      voucher_no: 'RC-1001',
      date: '2026-12-26',
      amount_paisa: 4_525_050,
    });

    const cashRows = parseCashBookCsv(SYNTHETIC_OFFICE_DEMO.cashbook_csv);
    expect(cashRows).toHaveLength(4);
    expect(cashRows[0]).toMatchObject({
      voucher_no: 'RC-1001',
      date: '2026-12-26',
      amount_paisa: 4_525_050,
    });
    expect(cashRows[2]).toMatchObject({
      voucher_no: 'PM-1003',
      amount_paisa: 3_210_075,
    });
  });

  it('reconciles synthetic demo with exact integer-paisa variance, exceptions, and locked safety boundary', () => {
    const result = reconcileTallyAndCashBook(SYNTHETIC_OFFICE_DEMO);
    expect(Object.isFrozen(TALLY_SAFETY_BOUNDARY)).toBe(true);
    expect(result.posting_locked).toBe(true);
    expect(result.read_only).toBe(true);
    expect(result.authorization).toBe(false);
    expect(result.execution).toBe('NOT_RUN');
    expect(result.zero_ai_calls).toBe(true);

    expect(result.summary).toEqual({
      tally_count: 4,
      cashbook_count: 4,
      tally_total_paisa: 10_590_125,
      cashbook_total_paisa: 9_895_125,
      net_variance_paisa: 695_000,
      matched_count: 2,
      exception_count: 3,
      tally_only_count: 1,
      cashbook_only_count: 1,
      amount_mismatch_count: 1,
      duplicate_voucher_count: 0,
    });

    const byVoucher = new Map(result.exceptions.map((e) => [e.voucher_no, e]));
    expect(byVoucher.get('RC-1001')?.status).toBe('matched');
    expect(byVoucher.get('PM-1003')?.status).toBe('amount_mismatch');
    expect(byVoucher.get('PM-1003')?.variance_paisa).toBe(30_000);
    expect(byVoucher.get('JR-1004')?.status).toBe('tally_only');
    expect(byVoucher.get('CB-1005')?.status).toBe('cashbook_only');
  });

  it('flags duplicate vouchers in Tally or Cash Book', () => {
    const xml = `<ENVELOPE>
      <VOUCHER><DATE>20261227</DATE><VOUCHERNUMBER>DUP-1</VOUCHERNUMBER><PARTYLEDGERNAME>A</PARTYLEDGERNAME><AMOUNT>100.00</AMOUNT></VOUCHER>
      <VOUCHER><DATE>20261227</DATE><VOUCHERNUMBER>DUP-1</VOUCHERNUMBER><PARTYLEDGERNAME>A</PARTYLEDGERNAME><AMOUNT>100.00</AMOUNT></VOUCHER>
    </ENVELOPE>`;
    const csv = 'date,voucher_no,party,amount\n2026-12-27,DUP-1,A,100.00';
    const result = reconcileTallyAndCashBook({ tally_xml: xml, cashbook_csv: csv });
    expect(result.summary.duplicate_voucher_count).toBe(1);
    expect(result.exceptions[0]?.status).toBe('duplicate_voucher');
    expect(result.exceptions[0]?.detail_code).toBe('DUPLICATE_IN_TALLY');
  });

  it('neutralizes spreadsheet formula injection in CSV export', () => {
    expect(escapeCsvFormulaCell("=CMD|' /C calc'!A0")).toBe("'=CMD|' /C calc'!A0");
    expect(escapeCsvFormulaCell('+1+1')).toBe("'+1+1");
    expect(escapeCsvFormulaCell('-50.00')).toBe("'-50.00");
    expect(escapeCsvFormulaCell('@SUM(A1:A2)')).toBe("'@SUM(A1:A2)");
    expect(escapeCsvFormulaCell('  =HYPERLINK("x")')).toBe(
      '\'  =HYPERLINK("x")'.includes(',') ? '' : '"\'  =HYPERLINK(""x"")"',
    );

    const csv = toFormulaSafeCsv(['party', 'amount'], [['=2+2,evil', '-10.00']]);
    expect(csv).toBe('party,amount\r\n"\'=2+2,evil",\'-10.00');
  });

  it('audits Factory BOM wastage using exact milli-units, basis points, and integer paisa', () => {
    const audit = auditFactoryBom(SYNTHETIC_OFFICE_DEMO.bom_rows);
    expect(audit.total_items).toBe(3);
    expect(audit.ok_count).toBe(1);
    expect(audit.within_tolerance_count).toBe(1);
    expect(audit.excess_count).toBe(1);
    // SKU-DEMO-02: +15 pcs / 500 = 300 bps (<= 400 limit), 15 * 3500 = 52500 paisa
    expect(audit.rows[1]).toMatchObject({
      wastage_bps: 300,
      status: 'within_tolerance',
      cost_impact_paisa: 52_500,
    });
    // SKU-DEMO-03: +2.4 ltr / 20 = 1200 bps (> 500 limit), 2.4 * 185000 = 444000 paisa
    expect(audit.rows[2]).toMatchObject({
      wastage_bps: 1200,
      status: 'excess_wastage',
      cost_impact_paisa: 444_000,
    });
    expect(audit.total_wastage_cost_paisa).toBe(496_500);
  });

  it('rejects unknown request keys and empty inputs in strict request validator', () => {
    expect(validateTallyReconcileRequest({ tally_xml: '', cashbook_csv: '' })).toBeNull();
    expect(
      validateTallyReconcileRequest({ tally_xml: '<ENVELOPE/>', cashbook_csv: '', extra: true }),
    ).toBeNull();
    expect(validateTallyReconcileRequest(SYNTHETIC_OFFICE_DEMO)).not.toBeNull();
  });
});
