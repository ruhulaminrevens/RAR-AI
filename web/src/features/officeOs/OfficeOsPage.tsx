import { type ChangeEvent, useEffect, useId, useState } from 'react';
import {
  DEFAULT_MAX_WASTAGE_BPS,
  formatPaisa,
  parseAmountToPaisa,
  SYNTHETIC_OFFICE_DEMO,
  type BomAuditInput,
  type BomRowStatus,
  type ExceptionStatus,
  type TallyReconcileResponse,
} from '../../../../shared/office/tallyBridge';
import { useSession } from '../../app/session';
import { Button } from '../../components/Button';
import { Icon, type IconName } from '../../components/Icon';
import { InlineAlert } from '../../components/InlineAlert';
import { Note, Page, PageHeader, Section } from '../../components/Page';
import { ApiFailure, apiJson } from '../../lib/api';
import { useI18n } from '../../lib/i18n';
import { errorKey } from '../../locales';
import styles from './officeOs.module.css';
import { useOfficeOsText } from './text';

interface BomDraftRow {
  key: string;
  sku: string;
  material: string;
  unit: string;
  planned_qty: string;
  actual_qty: string;
  unit_cost_bdt: string;
  max_wastage_bps: string;
}

interface ProblemState {
  heading: string;
  detail?: string;
  requestId: string | null;
}

function demoBomDrafts(): BomDraftRow[] {
  return SYNTHETIC_OFFICE_DEMO.bom_rows.map((row, idx) => ({
    key: `demo-${idx}`,
    sku: row.sku,
    material: row.material,
    unit: row.unit ?? 'kg',
    planned_qty: String(row.planned_qty),
    actual_qty: String(row.actual_qty),
    unit_cost_bdt: formatPaisa(row.unit_cost_paisa),
    max_wastage_bps: String(row.max_wastage_bps ?? DEFAULT_MAX_WASTAGE_BPS),
  }));
}

function exceptionTone(status: ExceptionStatus): { icon: IconName; cls: string } {
  switch (status) {
    case 'matched':
      return { icon: 'success', cls: styles.toneSuccess ?? '' };
    case 'amount_mismatch':
    case 'duplicate_voucher':
      return { icon: 'danger', cls: styles.toneDanger ?? '' };
    case 'tally_only':
    case 'cashbook_only':
      return { icon: 'warning', cls: styles.toneWarning ?? '' };
  }
}

function bomTone(status: BomRowStatus): { icon: IconName; cls: string } {
  switch (status) {
    case 'ok':
      return { icon: 'success', cls: styles.toneSuccess ?? '' };
    case 'within_tolerance':
    case 'under_consumption':
      return { icon: 'info', cls: styles.toneInfo ?? '' };
    case 'excess_wastage':
      return { icon: 'danger', cls: styles.toneDanger ?? '' };
  }
}

function formatMilli(milli: number): string {
  const sign = milli < 0 ? '-' : '';
  const abs = Math.abs(milli);
  const whole = Math.floor(abs / 1000);
  const frac = String(abs % 1000)
    .padStart(3, '0')
    .replace(/0+$/, '');
  return frac ? `${sign}${whole}.${frac}` : `${sign}${whole}`;
}

function formatBpsPercent(bps: number): string {
  const whole = Math.floor(bps / 100);
  const frac = String(bps % 100).padStart(2, '0');
  return `${whole}.${frac}%`;
}

export function OfficeOsPage() {
  const s = useOfficeOsText();
  const { t, formatDateTime, formatNumber } = useI18n();
  const { reportFailure } = useSession();

  const tallyXmlId = useId();
  const cashbookCsvId = useId();
  const tallyFileId = useId();
  const cashbookFileId = useId();

  const [tallyXml, setTallyXml] = useState('');
  const [cashbookCsv, setCashbookCsv] = useState('');
  const [bomDrafts, setBomDrafts] = useState<BomDraftRow[]>([]);
  const [submitting, setSubmitting] = useState(false);
  const [problem, setProblem] = useState<ProblemState | null>(null);
  const [result, setResult] = useState<TallyReconcileResponse | null>(null);
  const [filterMode, setFilterMode] = useState<'all' | 'exceptions'>('all');

  useEffect(() => {
    const cleanup = () => document.body.classList.remove('rar-print-office');
    window.addEventListener('afterprint', cleanup);
    return () => {
      window.removeEventListener('afterprint', cleanup);
      cleanup();
    };
  }, []);

  const handleLoadDemo = () => {
    setTallyXml(SYNTHETIC_OFFICE_DEMO.tally_xml);
    setCashbookCsv(SYNTHETIC_OFFICE_DEMO.cashbook_csv);
    setBomDrafts(demoBomDrafts());
    setProblem(null);
  };

  const handleClear = () => {
    setTallyXml('');
    setCashbookCsv('');
    setBomDrafts([]);
    setResult(null);
    setProblem(null);
  };

  const handleFileUpload = (setter: (text: string) => void) => async (e: ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    if (!file) return;
    const content = await file.text();
    setter(content);
    setProblem(null);
    e.target.value = '';
  };

  const handleAddBomRow = () => {
    setBomDrafts((prev) => [
      ...prev,
      {
        key: `row-${Date.now()}-${prev.length}`,
        sku: '',
        material: '',
        unit: 'kg',
        planned_qty: '10',
        actual_qty: '10',
        unit_cost_bdt: '100.00',
        max_wastage_bps: String(DEFAULT_MAX_WASTAGE_BPS),
      },
    ]);
  };

  const updateBomRow = (key: string, field: keyof Omit<BomDraftRow, 'key'>, value: string) => {
    setBomDrafts((prev) => prev.map((r) => (r.key === key ? { ...r, [field]: value } : r)));
  };

  const removeBomRow = (key: string) => {
    setBomDrafts((prev) => prev.filter((r) => r.key !== key));
  };

  const handleReconcile = async () => {
    if (!tallyXml.trim() && !cashbookCsv.trim()) {
      setProblem({ heading: s.clientErrorEmpty, requestId: null });
      return;
    }

    const bomRows: BomAuditInput[] = [];
    for (const draft of bomDrafts) {
      if (!draft.sku.trim() && !draft.material.trim()) continue;
      const costPaisa = parseAmountToPaisa(draft.unit_cost_bdt);
      const maxBps = Number(draft.max_wastage_bps.trim());
      if (costPaisa === null || costPaisa < 0 || !Number.isInteger(maxBps) || maxBps < 0 || maxBps > 10_000) {
        setProblem({ heading: s.clientErrorBomCost, requestId: null });
        return;
      }
      bomRows.push({
        sku: draft.sku.trim(),
        material: draft.material.trim(),
        unit: draft.unit.trim() || 'kg',
        planned_qty: draft.planned_qty.trim(),
        actual_qty: draft.actual_qty.trim(),
        unit_cost_paisa: costPaisa,
        max_wastage_bps: maxBps,
      });
    }

    setSubmitting(true);
    setProblem(null);
    try {
      const data = await apiJson<TallyReconcileResponse>('/api/v1/admin/office/tally-reconcile', {
        method: 'POST',
        body: JSON.stringify({
          tally_xml: tallyXml,
          cashbook_csv: cashbookCsv,
          ...(bomRows.length > 0 ? { bom_rows: bomRows } : {}),
        }),
      });
      setResult(data);
    } catch (err) {
      reportFailure(err);
      if (err instanceof ApiFailure && err.code === 'P3_BLOCKED') {
        setProblem({
          heading: t(errorKey('P3_BLOCKED')),
          detail: s.p3BlockedNote,
          requestId: err.requestId,
        });
      } else {
        setProblem({
          heading: t(errorKey(err instanceof ApiFailure ? err.code : 'UNKNOWN')),
          requestId: err instanceof ApiFailure ? err.requestId : null,
        });
      }
    } finally {
      setSubmitting(false);
    }
  };

  const handleDownloadCsv = () => {
    if (!result) return;
    const blob = new Blob([result.exception_csv], { type: 'text/csv;charset=utf-8' });
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = `rar-office-reconciliation-${result.source_binding.bundle_sha256.slice(0, 8)}.csv`;
    a.click();
    URL.revokeObjectURL(url);
  };

  const handlePrintA4 = () => {
    if (!result) return;
    document.body.classList.add('rar-print-office');
    try {
      window.print();
    } finally {
      window.setTimeout(() => document.body.classList.remove('rar-print-office'), 250);
    }
  };

  const visibleExceptions = result
    ? filterMode === 'exceptions'
      ? result.exceptions.filter((ex) => ex.status !== 'matched')
      : result.exceptions
    : [];

  return (
    <Page wide>
      <PageHeader title={s.title} description={s.description} />

      <Note icon="info">{s.standingNote}</Note>

      <div className={styles.actionRow}>
        <Button variant="secondary" type="button" onClick={handleLoadDemo} disabled={submitting}>
          <Icon name="excel" size={16} />
          <span>{s.loadDemo}</span>
        </Button>
        <Button
          variant="primary"
          type="button"
          loading={submitting}
          disabled={submitting}
          onClick={() => void handleReconcile()}
        >
          <Icon name="success" size={16} />
          <span>{submitting ? s.reconciling : s.reconcile}</span>
        </Button>
      </div>

      {problem && (
        <InlineAlert
          tone="danger"
          heading={problem.heading}
          action={{ label: s.retry, onClick: () => void handleReconcile() }}
          {...(problem.requestId ? { requestId: problem.requestId } : {})}
        >
          {problem.detail ? <p>{problem.detail}</p> : null}
        </InlineAlert>
      )}

      <Section id="office-os-inputs" title={s.inputsSection} icon="file" description={s.inputsDescription}>
        <div className={styles.inputGrid}>
          <div className={styles.inputColumn}>
            <label htmlFor={tallyFileId} className={styles.fileLabel}>
              {s.tallyFileLabel}
            </label>
            <input
              id={tallyFileId}
              type="file"
              accept=".xml,text/xml,application/xml"
              className={styles.fileInput}
              onChange={(e) => void handleFileUpload(setTallyXml)(e)}
            />
            <label htmlFor={tallyXmlId} className={styles.fileLabel}>
              {s.tallyXmlLabel}
            </label>
            <textarea
              id={tallyXmlId}
              className={styles.codeArea}
              value={tallyXml}
              placeholder={s.tallyXmlPlaceholder}
              onChange={(e) => setTallyXml(e.target.value)}
            />
          </div>

          <div className={styles.inputColumn}>
            <label htmlFor={cashbookFileId} className={styles.fileLabel}>
              {s.cashbookFileLabel}
            </label>
            <input
              id={cashbookFileId}
              type="file"
              accept=".csv,text/csv"
              className={styles.fileInput}
              onChange={(e) => void handleFileUpload(setCashbookCsv)(e)}
            />
            <label htmlFor={cashbookCsvId} className={styles.fileLabel}>
              {s.cashbookCsvLabel}
            </label>
            <textarea
              id={cashbookCsvId}
              className={styles.codeArea}
              value={cashbookCsv}
              placeholder={s.cashbookCsvPlaceholder}
              onChange={(e) => setCashbookCsv(e.target.value)}
            />
          </div>
        </div>

        <div className={styles.actionRow}>
          <Button variant="secondary" type="button" onClick={handleAddBomRow} disabled={submitting}>
            <Icon name="plus" size={16} />
            <span>{s.addBomRow}</span>
          </Button>
          <Button variant="secondary" type="button" onClick={handleClear} disabled={submitting}>
            <Icon name="trash" size={16} />
            <span>{s.clear}</span>
          </Button>
        </div>
      </Section>

      {bomDrafts.length > 0 && (
        <Section id="office-os-bom-inputs" title={s.bomSection} icon="data" description={s.bomDescription}>
          <div className={styles.bomList}>
            {bomDrafts.map((row) => (
              <div key={row.key} className={styles.bomRowCard}>
                <div className={styles.fieldMini}>
                  <label htmlFor={`sku-${row.key}`}>{s.bomColSku}</label>
                  <input
                    id={`sku-${row.key}`}
                    value={row.sku}
                    onChange={(e) => updateBomRow(row.key, 'sku', e.target.value)}
                  />
                </div>
                <div className={styles.fieldMini}>
                  <label htmlFor={`mat-${row.key}`}>{s.bomColMaterial}</label>
                  <input
                    id={`mat-${row.key}`}
                    value={row.material}
                    onChange={(e) => updateBomRow(row.key, 'material', e.target.value)}
                  />
                </div>
                <div className={styles.fieldMini}>
                  <label htmlFor={`unit-${row.key}`}>{s.bomColUnit}</label>
                  <input
                    id={`unit-${row.key}`}
                    value={row.unit}
                    onChange={(e) => updateBomRow(row.key, 'unit', e.target.value)}
                  />
                </div>
                <div className={styles.fieldMini}>
                  <label htmlFor={`plan-${row.key}`}>{s.bomColPlanned}</label>
                  <input
                    id={`plan-${row.key}`}
                    value={row.planned_qty}
                    onChange={(e) => updateBomRow(row.key, 'planned_qty', e.target.value)}
                  />
                </div>
                <div className={styles.fieldMini}>
                  <label htmlFor={`act-${row.key}`}>{s.bomColActual}</label>
                  <input
                    id={`act-${row.key}`}
                    value={row.actual_qty}
                    onChange={(e) => updateBomRow(row.key, 'actual_qty', e.target.value)}
                  />
                </div>
                <div className={styles.fieldMini}>
                  <label htmlFor={`cost-${row.key}`}>{s.bomColUnitCost}</label>
                  <input
                    id={`cost-${row.key}`}
                    value={row.unit_cost_bdt}
                    onChange={(e) => updateBomRow(row.key, 'unit_cost_bdt', e.target.value)}
                  />
                </div>
                <div className={styles.fieldMini}>
                  <label htmlFor={`bps-${row.key}`}>{s.bomColMaxBps}</label>
                  <input
                    id={`bps-${row.key}`}
                    value={row.max_wastage_bps}
                    onChange={(e) => updateBomRow(row.key, 'max_wastage_bps', e.target.value)}
                  />
                </div>
                <Button variant="secondary" type="button" onClick={() => removeBomRow(row.key)}>
                  {s.removeRow}
                </Button>
              </div>
            ))}
          </div>
        </Section>
      )}

      {result && (
        <div className={styles.printRoot}>
          <h2 className={styles.printOnlyHeading}>{s.printHeading}</h2>

          <Section
            id="office-os-summary"
            title={s.summarySection}
            icon="summary"
            description={s.summaryDescription}
            actions={
              <div className={`${styles.actionRow} ${styles.noPrint}`}>
                <Button variant="secondary" type="button" onClick={handleDownloadCsv}>
                  <Icon name="arrowDown" size={16} />
                  <span>{s.downloadCsv}</span>
                </Button>
                <Button variant="secondary" type="button" onClick={handlePrintA4}>
                  <Icon name="print" size={16} />
                  <span>{s.printA4}</span>
                </Button>
              </div>
            }
          >
            <dl className={styles.kpiGrid}>
              <div className={styles.kpiCard}>
                <dt className={styles.kpiLabel}>{s.kpiTallyTotal}</dt>
                <dd className={styles.kpiValue}>৳{formatPaisa(result.summary.tally_total_paisa)}</dd>
                <dd className={styles.kpiSub}>
                  {formatNumber(result.summary.tally_count)} {s.kpiVouchersSuffix}
                </dd>
              </div>
              <div className={styles.kpiCard}>
                <dt className={styles.kpiLabel}>{s.kpiCashbookTotal}</dt>
                <dd className={styles.kpiValue}>৳{formatPaisa(result.summary.cashbook_total_paisa)}</dd>
                <dd className={styles.kpiSub}>
                  {formatNumber(result.summary.cashbook_count)} {s.kpiRowsSuffix}
                </dd>
              </div>
              <div className={styles.kpiCard}>
                <dt className={styles.kpiLabel}>{s.kpiNetVariance}</dt>
                <dd className={styles.kpiValue}>৳{formatPaisa(result.summary.net_variance_paisa)}</dd>
                <dd className={styles.kpiSub}>
                  {formatNumber(result.summary.matched_count)} {s.kpiMatchedSuffix}
                </dd>
              </div>
              <div className={styles.kpiCard}>
                <dt className={styles.kpiLabel}>{s.kpiExceptions}</dt>
                <dd className={styles.kpiValue}>{formatNumber(result.summary.exception_count)}</dd>
                <dd className={styles.kpiSub}>
                  {formatNumber(result.summary.amount_mismatch_count)} /{' '}
                  {formatNumber(result.summary.tally_only_count)} /{' '}
                  {formatNumber(result.summary.cashbook_only_count)}
                </dd>
              </div>
              <div className={styles.kpiCard}>
                <dt className={styles.kpiLabel}>{s.kpiWastageCost}</dt>
                <dd className={styles.kpiValue}>৳{formatPaisa(result.bom_audit.total_wastage_cost_paisa)}</dd>
                <dd className={styles.kpiSub}>
                  {formatNumber(result.bom_audit.excess_count)} {s.kpiExcessSuffix}
                </dd>
              </div>
            </dl>
          </Section>

          <Section
            id="office-os-binding"
            title={s.bindingSection}
            icon="success"
            description={s.bindingDescription}
          >
            <div className={styles.badgeRow}>
              <span className={`${styles.badge} ${styles.toneSuccess}`}>
                <Icon name="success" size={14} />
                <span>{s.badgePostingLocked}</span>
              </span>
              <span className={`${styles.badge} ${styles.toneSuccess}`}>
                <Icon name="success" size={14} />
                <span>{s.badgeZeroAi}</span>
              </span>
              <span className={`${styles.badge} ${styles.toneInfo}`}>
                <Icon name="info" size={14} />
                <span>{s.badgeReadOnly}</span>
              </span>
            </div>
            <dl className={styles.bindingList}>
              <div className={styles.bindingItem}>
                <dt className={styles.bindingKey}>{s.bindingBundle}</dt>
                <dd className={styles.bindingVal}>{result.source_binding.bundle_sha256}</dd>
              </div>
              <div className={styles.bindingItem}>
                <dt className={styles.bindingKey}>{s.bindingTally}</dt>
                <dd className={styles.bindingVal}>{result.source_binding.tally_xml_sha256}</dd>
              </div>
              <div className={styles.bindingItem}>
                <dt className={styles.bindingKey}>{s.bindingCashbook}</dt>
                <dd className={styles.bindingVal}>{result.source_binding.cashbook_csv_sha256}</dd>
              </div>
              <div className={styles.bindingItem}>
                <dt className={styles.bindingKey}>{s.bindingComputedAt}</dt>
                <dd className={styles.bindingVal}>{formatDateTime(result.source_binding.computed_at)}</dd>
              </div>
            </dl>
          </Section>

          <Section
            id="office-os-ledger"
            title={s.ledgerSection}
            icon="warning"
            description={s.ledgerDescription}
            actions={
              <div className={`${styles.filterRow} ${styles.noPrint}`}>
                <Button
                  variant={filterMode === 'all' ? 'primary' : 'secondary'}
                  type="button"
                  onClick={() => setFilterMode('all')}
                >
                  {s.filterAll}
                </Button>
                <Button
                  variant={filterMode === 'exceptions' ? 'primary' : 'secondary'}
                  type="button"
                  onClick={() => setFilterMode('exceptions')}
                >
                  {s.filterExceptions}
                </Button>
              </div>
            }
          >
            {visibleExceptions.length === 0 ? (
              <p className={styles.emptyNote}>{s.ledgerEmpty}</p>
            ) : (
              <div className={styles.tableWrap} role="region" aria-label={s.ledgerCaption} tabIndex={0}>
                <table className={styles.dataTable} aria-label={s.ledgerCaption}>
                  <thead>
                    <tr>
                      <th scope="col">{s.colVoucher}</th>
                      <th scope="col">{s.colDate}</th>
                      <th scope="col">{s.colParty}</th>
                      <th scope="col">{s.colStatus}</th>
                      <th scope="col">{s.colTally}</th>
                      <th scope="col">{s.colCashbook}</th>
                      <th scope="col">{s.colVariance}</th>
                    </tr>
                  </thead>
                  <tbody>
                    {visibleExceptions.map((ex) => {
                      const tone = exceptionTone(ex.status);
                      return (
                        <tr key={ex.id}>
                          <td className={styles.monoCell}>{ex.voucher_no}</td>
                          <td>{ex.date}</td>
                          <td>{ex.party}</td>
                          <td>
                            <span className={`${styles.badge} ${tone.cls}`}>
                              <Icon name={tone.icon} size={14} />
                              <span>{s.statusLabels[ex.status]}</span>
                            </span>
                          </td>
                          <td className={styles.numCell}>{formatPaisa(ex.tally_paisa)}</td>
                          <td className={styles.numCell}>{formatPaisa(ex.cashbook_paisa)}</td>
                          <td className={styles.numCell}>{formatPaisa(ex.variance_paisa)}</td>
                        </tr>
                      );
                    })}
                  </tbody>
                </table>
              </div>
            )}
          </Section>

          <Section
            id="office-os-bom-audit"
            title={s.bomAuditSection}
            icon="data"
            description={s.bomAuditDescription}
          >
            {result.bom_audit.rows.length === 0 ? (
              <p className={styles.emptyNote}>{s.bomAuditEmpty}</p>
            ) : (
              <div className={styles.tableWrap} role="region" aria-label={s.bomAuditCaption} tabIndex={0}>
                <table className={styles.dataTable} aria-label={s.bomAuditCaption}>
                  <thead>
                    <tr>
                      <th scope="col">{s.colSku}</th>
                      <th scope="col">{s.colMaterial}</th>
                      <th scope="col">{s.colPlannedActual}</th>
                      <th scope="col">{s.colWastagePct}</th>
                      <th scope="col">{s.colThresholdPct}</th>
                      <th scope="col">{s.colCostImpact}</th>
                      <th scope="col">{s.colStatus}</th>
                    </tr>
                  </thead>
                  <tbody>
                    {result.bom_audit.rows.map((row) => {
                      const tone = bomTone(row.status);
                      return (
                        <tr key={`${row.sku}-${row.material}`}>
                          <td className={styles.monoCell}>{row.sku}</td>
                          <td>{row.material}</td>
                          <td className={styles.numCell}>
                            {formatMilli(row.planned_milli)} / {formatMilli(row.actual_milli)} {row.unit}
                          </td>
                          <td className={styles.numCell}>{formatBpsPercent(row.wastage_bps)}</td>
                          <td className={styles.numCell}>{formatBpsPercent(row.threshold_bps)}</td>
                          <td className={styles.numCell}>{formatPaisa(row.cost_impact_paisa)}</td>
                          <td>
                            <span className={`${styles.badge} ${tone.cls}`}>
                              <Icon name={tone.icon} size={14} />
                              <span>{s.bomStatusLabels[row.status]}</span>
                            </span>
                          </td>
                        </tr>
                      );
                    })}
                  </tbody>
                </table>
              </div>
            )}
          </Section>
        </div>
      )}
    </Page>
  );
}
