import { useEffect, useId, useState } from 'react';
import {
  SYNTHETIC_ECONOMICS_DEMO,
  type EconomicsSimulateResponse,
} from '../../../../shared/business/economicsSimulator';
import {
  formatPaisa,
  normalizeBanglaDigits,
  parseAmountToPaisa,
} from '../../../../shared/office/tallyBridge';
import { useSession } from '../../app/session';
import { Button } from '../../components/Button';
import { Icon } from '../../components/Icon';
import { InlineAlert } from '../../components/InlineAlert';
import { Note, Page, PageHeader, Section } from '../../components/Page';
import { ApiFailure, apiJson } from '../../lib/api';
import { useI18n } from '../../lib/i18n';
import { errorKey } from '../../locales';
import styles from './economics.module.css';
import { useEconomicsText } from './text';

interface ProblemState {
  heading: string;
  detail?: string;
  requestId: string | null;
}

function formatBpsPercent(bps: number): string {
  const sign = bps < 0 ? '-' : '';
  const abs = Math.abs(bps);
  return `${sign}${Math.floor(abs / 100)}.${String(abs % 100).padStart(2, '0')}%`;
}

export function EconomicsPage() {
  const s = useEconomicsText();
  const { t, formatNumber } = useI18n();
  const { reportFailure } = useSession();

  const ids = {
    product: useId(),
    selling: useId(),
    material: useId(),
    wastage: useId(),
    packaging: useId(),
    labor: useId(),
    delivery: useId(),
    fixed: useId(),
    units: useId(),
  };

  const [productName, setProductName] = useState(SYNTHETIC_ECONOMICS_DEMO.product_name);
  const [sellingBdt, setSellingBdt] = useState(formatPaisa(SYNTHETIC_ECONOMICS_DEMO.selling_price_paisa));
  const [materialBdt, setMaterialBdt] = useState(formatPaisa(SYNTHETIC_ECONOMICS_DEMO.material_cost_paisa));
  const [wastageBps, setWastageBps] = useState(String(SYNTHETIC_ECONOMICS_DEMO.bom_wastage_bps));
  const [packagingBdt, setPackagingBdt] = useState(
    formatPaisa(SYNTHETIC_ECONOMICS_DEMO.packaging_cost_paisa),
  );
  const [laborBdt, setLaborBdt] = useState(formatPaisa(SYNTHETIC_ECONOMICS_DEMO.direct_labor_paisa));
  const [deliveryBdt, setDeliveryBdt] = useState(
    formatPaisa(SYNTHETIC_ECONOMICS_DEMO.delivery_marketing_paisa),
  );
  const [fixedBdt, setFixedBdt] = useState(formatPaisa(SYNTHETIC_ECONOMICS_DEMO.monthly_fixed_cost_paisa));
  const [unitsText, setUnitsText] = useState(String(SYNTHETIC_ECONOMICS_DEMO.expected_monthly_units));

  const [submitting, setSubmitting] = useState(false);
  const [problem, setProblem] = useState<ProblemState | null>(null);
  const [result, setResult] = useState<EconomicsSimulateResponse | null>(null);

  useEffect(() => {
    const cleanup = () => document.body.classList.remove('rar-print-economics');
    window.addEventListener('afterprint', cleanup);
    return () => {
      window.removeEventListener('afterprint', cleanup);
      cleanup();
    };
  }, []);

  const handleLoadDemo = () => {
    setProductName(SYNTHETIC_ECONOMICS_DEMO.product_name);
    setSellingBdt(formatPaisa(SYNTHETIC_ECONOMICS_DEMO.selling_price_paisa));
    setMaterialBdt(formatPaisa(SYNTHETIC_ECONOMICS_DEMO.material_cost_paisa));
    setWastageBps(String(SYNTHETIC_ECONOMICS_DEMO.bom_wastage_bps));
    setPackagingBdt(formatPaisa(SYNTHETIC_ECONOMICS_DEMO.packaging_cost_paisa));
    setLaborBdt(formatPaisa(SYNTHETIC_ECONOMICS_DEMO.direct_labor_paisa));
    setDeliveryBdt(formatPaisa(SYNTHETIC_ECONOMICS_DEMO.delivery_marketing_paisa));
    setFixedBdt(formatPaisa(SYNTHETIC_ECONOMICS_DEMO.monthly_fixed_cost_paisa));
    setUnitsText(String(SYNTHETIC_ECONOMICS_DEMO.expected_monthly_units));
    setProblem(null);
  };

  const handleSimulate = async () => {
    const selling = parseAmountToPaisa(sellingBdt);
    const material = parseAmountToPaisa(materialBdt);
    const packaging = parseAmountToPaisa(packagingBdt);
    const labor = parseAmountToPaisa(laborBdt);
    const delivery = parseAmountToPaisa(deliveryBdt);
    const fixed = parseAmountToPaisa(fixedBdt);
    const wastage = Number(normalizeBanglaDigits(wastageBps).trim());
    const units = Number(normalizeBanglaDigits(unitsText).trim());

    if (
      productName.trim().length < 2 ||
      selling === null ||
      selling <= 0 ||
      material === null ||
      material < 0 ||
      packaging === null ||
      packaging < 0 ||
      labor === null ||
      labor < 0 ||
      delivery === null ||
      delivery < 0 ||
      fixed === null ||
      fixed < 0 ||
      !Number.isInteger(wastage) ||
      wastage < 0 ||
      wastage > 5000 ||
      !Number.isInteger(units) ||
      units < 1
    ) {
      setProblem({ heading: s.clientErrorInvalid, requestId: null });
      return;
    }

    setSubmitting(true);
    setProblem(null);
    try {
      const data = await apiJson<EconomicsSimulateResponse>('/api/v1/admin/business/economics-simulate', {
        method: 'POST',
        body: JSON.stringify({
          product_name: productName.trim(),
          selling_price_paisa: selling,
          material_cost_paisa: material,
          bom_wastage_bps: wastage,
          packaging_cost_paisa: packaging,
          direct_labor_paisa: labor,
          delivery_marketing_paisa: delivery,
          monthly_fixed_cost_paisa: fixed,
          expected_monthly_units: units,
        }),
      });
      setResult(data);
    } catch (err) {
      reportFailure(err);
      if (err instanceof ApiFailure && err.code === 'P3_BLOCKED') {
        setProblem({
          heading: t(errorKey('P3_BLOCKED')),
          detail: s.p3BlockedDetail,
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
    const blob = new Blob([result.scenario_csv], { type: 'text/csv;charset=utf-8' });
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = `rar-economics-${result.input_sha256.slice(0, 8)}.csv`;
    a.click();
    URL.revokeObjectURL(url);
  };

  const handlePrintA4 = () => {
    if (!result) return;
    document.body.classList.add('rar-print-economics');
    try {
      window.print();
    } finally {
      window.setTimeout(() => document.body.classList.remove('rar-print-economics'), 250);
    }
  };

  return (
    <Page wide>
      <PageHeader title={s.title} description={s.description} />

      <Note icon="info">{s.standingNote}</Note>

      <div className={styles.actionRow}>
        <Button variant="secondary" type="button" onClick={handleLoadDemo} disabled={submitting}>
          <Icon name="data" size={16} />
          <span>{s.loadDemo}</span>
        </Button>
        <Button
          variant="primary"
          type="button"
          loading={submitting}
          disabled={submitting}
          onClick={() => void handleSimulate()}
        >
          <Icon name="success" size={16} />
          <span>{submitting ? s.simulating : s.simulate}</span>
        </Button>
      </div>

      {problem && (
        <InlineAlert
          tone="danger"
          heading={problem.heading}
          action={{ label: s.retry, onClick: () => void handleSimulate() }}
          {...(problem.requestId ? { requestId: problem.requestId } : {})}
        >
          {problem.detail ? <p>{problem.detail}</p> : null}
        </InlineAlert>
      )}

      <Section id="economics-inputs" title={s.inputsSection} icon="excel" description={s.inputsDescription}>
        <div className={styles.formGrid}>
          <div className={styles.field}>
            <label htmlFor={ids.product}>{s.productLabel}</label>
            <input id={ids.product} value={productName} onChange={(e) => setProductName(e.target.value)} />
          </div>
          <div className={styles.field}>
            <label htmlFor={ids.selling}>{s.sellingLabel}</label>
            <input id={ids.selling} value={sellingBdt} onChange={(e) => setSellingBdt(e.target.value)} />
          </div>
          <div className={styles.field}>
            <label htmlFor={ids.material}>{s.materialLabel}</label>
            <input id={ids.material} value={materialBdt} onChange={(e) => setMaterialBdt(e.target.value)} />
          </div>
          <div className={styles.field}>
            <label htmlFor={ids.wastage}>{s.wastageBpsLabel}</label>
            <input id={ids.wastage} value={wastageBps} onChange={(e) => setWastageBps(e.target.value)} />
          </div>
          <div className={styles.field}>
            <label htmlFor={ids.packaging}>{s.packagingLabel}</label>
            <input
              id={ids.packaging}
              value={packagingBdt}
              onChange={(e) => setPackagingBdt(e.target.value)}
            />
          </div>
          <div className={styles.field}>
            <label htmlFor={ids.labor}>{s.laborLabel}</label>
            <input id={ids.labor} value={laborBdt} onChange={(e) => setLaborBdt(e.target.value)} />
          </div>
          <div className={styles.field}>
            <label htmlFor={ids.delivery}>{s.deliveryLabel}</label>
            <input id={ids.delivery} value={deliveryBdt} onChange={(e) => setDeliveryBdt(e.target.value)} />
          </div>
          <div className={styles.field}>
            <label htmlFor={ids.fixed}>{s.fixedCostLabel}</label>
            <input id={ids.fixed} value={fixedBdt} onChange={(e) => setFixedBdt(e.target.value)} />
          </div>
          <div className={styles.field}>
            <label htmlFor={ids.units}>{s.unitsLabel}</label>
            <input id={ids.units} value={unitsText} onChange={(e) => setUnitsText(e.target.value)} />
          </div>
        </div>
      </Section>

      {result && (
        <div className={styles.printRoot}>
          <h2 className={styles.printOnlyHeading}>{s.printHeading}</h2>

          <Section
            id="economics-summary"
            title={s.summarySection}
            icon="summary"
            description={s.summaryDescription}
          >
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

            <dl className={styles.kpiGrid}>
              <div className={styles.kpiCard}>
                <dt className={styles.kpiLabel}>{s.kpiUnitCogs}</dt>
                <dd className={styles.kpiValue}>৳{formatPaisa(result.base.unit_cogs_paisa)}</dd>
                <dd className={styles.kpiSub}>
                  ৳{formatPaisa(result.base.wastage_cost_paisa)} {s.kpiWastageSuffix}
                </dd>
              </div>
              <div className={styles.kpiCard}>
                <dt className={styles.kpiLabel}>{s.kpiContribution}</dt>
                <dd className={styles.kpiValue}>৳{formatPaisa(result.base.contribution_margin_paisa)}</dd>
                <dd className={styles.kpiSub}>
                  {formatBpsPercent(result.base.gross_margin_bps)} {s.kpiGrossMarginSuffix}
                </dd>
              </div>
              <div className={styles.kpiCard}>
                <dt className={styles.kpiLabel}>{s.kpiBreakEven}</dt>
                <dd className={styles.kpiValue}>
                  {result.base.break_even_units === null
                    ? s.breakEvenStatus.UNREACHABLE
                    : formatNumber(result.base.break_even_units)}
                </dd>
                <dd className={styles.kpiSub}>
                  {result.base.break_even_revenue_paisa === null
                    ? '—'
                    : `৳${formatPaisa(result.base.break_even_revenue_paisa)}`}
                </dd>
              </div>
              <div className={styles.kpiCard}>
                <dt className={styles.kpiLabel}>{s.kpiMonthlyProfit}</dt>
                <dd className={styles.kpiValue}>৳{formatPaisa(result.base.monthly_net_profit_paisa)}</dd>
                <dd className={styles.kpiSub}>
                  {s.kpiAnnualProfit}: ৳{formatPaisa(result.base.annual_net_profit_paisa)}
                </dd>
              </div>
              <div className={styles.kpiCard}>
                <dt className={styles.kpiLabel}>{s.hashLabel}</dt>
                <dd className={`${styles.kpiSub} ${styles.mono}`}>{result.input_sha256.slice(0, 16)}</dd>
              </div>
            </dl>
          </Section>

          <Section
            id="economics-scenarios"
            title={s.scenariosSection}
            icon="data"
            description={s.scenariosDescription}
          >
            <div className={styles.tableWrap} role="region" aria-label={s.scenariosCaption} tabIndex={0}>
              <table className={styles.dataTable} aria-label={s.scenariosCaption}>
                <thead>
                  <tr>
                    <th scope="col">{s.colScenario}</th>
                    <th scope="col">{s.colUnits}</th>
                    <th scope="col">{s.colPrice}</th>
                    <th scope="col">{s.colCogs}</th>
                    <th scope="col">{s.colMargin}</th>
                    <th scope="col">{s.colBreakEven}</th>
                    <th scope="col">{s.colMonthlyProfit}</th>
                    <th scope="col">{s.colAnnualProfit}</th>
                  </tr>
                </thead>
                <tbody>
                  {result.scenarios.map((sc) => (
                    <tr key={sc.id}>
                      <td>{s.scenarios[sc.id]}</td>
                      <td className={styles.numCell}>{formatNumber(sc.monthly_units)}</td>
                      <td className={styles.numCell}>{formatPaisa(sc.selling_price_paisa)}</td>
                      <td className={styles.numCell}>{formatPaisa(sc.unit_cogs_paisa)}</td>
                      <td className={styles.numCell}>{formatPaisa(sc.contribution_margin_paisa)}</td>
                      <td>
                        <span
                          className={`${styles.badge} ${
                            sc.break_even_status === 'REACHABLE' ? styles.toneSuccess : styles.toneDanger
                          }`}
                        >
                          {sc.break_even_units === null
                            ? s.breakEvenStatus.UNREACHABLE
                            : formatNumber(sc.break_even_units)}
                        </span>
                      </td>
                      <td className={styles.numCell}>{formatPaisa(sc.monthly_net_profit_paisa)}</td>
                      <td className={styles.numCell}>{formatPaisa(sc.annual_net_profit_paisa)}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          </Section>
        </div>
      )}
    </Page>
  );
}
