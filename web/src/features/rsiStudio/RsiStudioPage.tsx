import { useCallback, useEffect, useId, useRef, useState } from 'react';
import {
  ALL_RSI_TARGETS,
  SYNTHETIC_RSI_DEMO,
  type RsiEvalMetrics,
  type RsiEvaluateResponse,
  type RsiProposalTarget,
  type RsiStudioSnapshot,
  type RsiVerdict,
} from '../../../../shared/rsi/evolutionStudio';
import { useSession } from '../../app/session';
import { Button } from '../../components/Button';
import { Icon, type IconName } from '../../components/Icon';
import { InlineAlert } from '../../components/InlineAlert';
import { Note, Page, PageHeader, Section } from '../../components/Page';
import { Skeleton } from '../../components/Skeleton';
import { ApiFailure, apiJson } from '../../lib/api';
import { useI18n } from '../../lib/i18n';
import { errorKey } from '../../locales';
import styles from './rsiStudio.module.css';
import { useRsiStudioText } from './text';

interface MetricsDraft {
  cases: string;
  passed: string;
  safety_failures: string;
  latency_ms: string;
  input_tokens: string;
}

interface ProblemState {
  heading: string;
  detail?: string;
  requestId: string | null;
}

function toDraft(m: RsiEvalMetrics): MetricsDraft {
  return {
    cases: String(m.cases),
    passed: String(m.passed),
    safety_failures: String(m.safety_failures),
    latency_ms: String(m.latency_ms),
    input_tokens: String(m.input_tokens),
  };
}

function parseDraft(d: MetricsDraft): RsiEvalMetrics | null {
  const cases = Number(d.cases.trim());
  const passed = Number(d.passed.trim());
  const safety = Number(d.safety_failures.trim());
  const latency = Number(d.latency_ms.trim());
  const tokens = Number(d.input_tokens.trim());
  if (
    !Number.isInteger(cases) ||
    cases < 1 ||
    !Number.isInteger(passed) ||
    passed < 0 ||
    passed > cases ||
    !Number.isInteger(safety) ||
    safety < 0 ||
    safety > cases ||
    !Number.isInteger(latency) ||
    latency < 1 ||
    !Number.isInteger(tokens) ||
    tokens < 1
  ) {
    return null;
  }
  return { cases, passed, safety_failures: safety, latency_ms: latency, input_tokens: tokens };
}

function verdictTone(verdict: RsiVerdict): { icon: IconName; cls: string } {
  switch (verdict) {
    case 'CANDIDATE_FOR_HUMAN_REVIEW':
      return { icon: 'success', cls: styles.toneSuccess ?? '' };
    case 'HOLD':
      return { icon: 'warning', cls: styles.toneWarning ?? '' };
    case 'REJECT':
      return { icon: 'danger', cls: styles.toneDanger ?? '' };
  }
}

export function RsiStudioPage() {
  const s = useRsiStudioText();
  const { t, formatNumber } = useI18n();
  const { reportFailure } = useSession();

  const titleId = useId();
  const summaryId = useId();
  const targetId = useId();

  const [studio, setStudio] = useState<RsiStudioSnapshot | null>(null);
  const [loadingStudio, setLoadingStudio] = useState(true);
  const [studioProblem, setStudioProblem] = useState<ProblemState | null>(null);

  const [title, setTitle] = useState(SYNTHETIC_RSI_DEMO.title);
  const [summary, setSummary] = useState(SYNTHETIC_RSI_DEMO.summary);
  const [target, setTarget] = useState<RsiProposalTarget>(SYNTHETIC_RSI_DEMO.target);
  const [sameSuite, setSameSuite] = useState(SYNTHETIC_RSI_DEMO.same_suite);
  const [baseline, setBaseline] = useState<MetricsDraft>(() => toDraft(SYNTHETIC_RSI_DEMO.baseline));
  const [candidate, setCandidate] = useState<MetricsDraft>(() => toDraft(SYNTHETIC_RSI_DEMO.candidate));

  const [evaluating, setEvaluating] = useState(false);
  const [evalProblem, setEvalProblem] = useState<ProblemState | null>(null);
  const [evaluation, setEvaluation] = useState<RsiEvaluateResponse | null>(null);

  const alive = useRef(true);
  const seqRef = useRef(0);

  useEffect(() => {
    alive.current = true;
    return () => {
      alive.current = false;
    };
  }, []);

  const loadStudio = useCallback(async () => {
    const seq = ++seqRef.current;
    setLoadingStudio(true);
    setStudioProblem(null);
    try {
      const data = await apiJson<RsiStudioSnapshot>('/api/v1/admin/rsi/studio');
      if (alive.current && seq === seqRef.current) setStudio(data);
    } catch (err) {
      reportFailure(err);
      if (alive.current && seq === seqRef.current) {
        setStudioProblem({
          heading: t(errorKey(err instanceof ApiFailure ? err.code : 'UNKNOWN')),
          requestId: err instanceof ApiFailure ? err.requestId : null,
        });
      }
    } finally {
      if (alive.current && seq === seqRef.current) setLoadingStudio(false);
    }
  }, [reportFailure, t]);

  useEffect(() => {
    void loadStudio();
  }, [loadStudio]);

  const handleLoadDemo = () => {
    setTitle(SYNTHETIC_RSI_DEMO.title);
    setSummary(SYNTHETIC_RSI_DEMO.summary);
    setTarget(SYNTHETIC_RSI_DEMO.target);
    setSameSuite(SYNTHETIC_RSI_DEMO.same_suite);
    setBaseline(toDraft(SYNTHETIC_RSI_DEMO.baseline));
    setCandidate(toDraft(SYNTHETIC_RSI_DEMO.candidate));
    setEvalProblem(null);
  };

  const handleEvaluate = async () => {
    const base = parseDraft(baseline);
    const cand = parseDraft(candidate);
    if (title.trim().length < 3 || summary.trim().length < 5 || !base || !cand) {
      setEvalProblem({ heading: s.clientErrorForm, requestId: null });
      return;
    }

    setEvaluating(true);
    setEvalProblem(null);
    try {
      const data = await apiJson<RsiEvaluateResponse>('/api/v1/admin/rsi/evaluate', {
        method: 'POST',
        body: JSON.stringify({
          title: title.trim(),
          summary: summary.trim(),
          target,
          same_suite: sameSuite,
          baseline: base,
          candidate: cand,
        }),
      });
      setEvaluation(data);
    } catch (err) {
      reportFailure(err);
      if (err instanceof ApiFailure && err.code === 'P3_BLOCKED') {
        setEvalProblem({
          heading: t(errorKey('P3_BLOCKED')),
          detail: s.p3BlockedDetail,
          requestId: err.requestId,
        });
      } else {
        setEvalProblem({
          heading: t(errorKey(err instanceof ApiFailure ? err.code : 'UNKNOWN')),
          requestId: err instanceof ApiFailure ? err.requestId : null,
        });
      }
    } finally {
      setEvaluating(false);
    }
  };

  const downloadFile = (content: string, mime: string, filename: string) => {
    const blob = new Blob([content], { type: mime });
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = filename;
    a.click();
    URL.revokeObjectURL(url);
  };

  return (
    <Page wide>
      <PageHeader title={s.title} description={s.description} />

      <Note icon="info">{s.standingNote}</Note>

      <div className={styles.actionRow}>
        <Button
          variant="secondary"
          type="button"
          loading={loadingStudio}
          disabled={loadingStudio}
          onClick={() => void loadStudio()}
        >
          <Icon name="refresh" size={16} />
          <span>{loadingStudio ? s.refreshing : s.refresh}</span>
        </Button>
        <Button variant="secondary" type="button" onClick={handleLoadDemo} disabled={evaluating}>
          <Icon name="file" size={16} />
          <span>{s.loadDemo}</span>
        </Button>
      </div>

      {studioProblem && (
        <InlineAlert
          tone="danger"
          heading={studioProblem.heading}
          action={{ label: s.retry, onClick: () => void loadStudio() }}
          {...(studioProblem.requestId ? { requestId: studioProblem.requestId } : {})}
        />
      )}

      {loadingStudio && !studio && <Skeleton lines={4} />}

      {studio && (
        <>
          <Section
            id="rsi-constitution"
            title={s.constitutionSection}
            icon="key"
            description={s.constitutionDescription}
          >
            <ul className={styles.controlList}>
              {studio.constitution.map((ctrl) => (
                <li key={ctrl.id} className={styles.controlCard}>
                  <p className={styles.controlTitle}>{s.controls[ctrl.id]}</p>
                  <span className={`${styles.badge} ${styles.toneDanger}`}>
                    <Icon name="success" size={14} />
                    <span>{s.immutableBadge}</span>
                  </span>
                </li>
              ))}
            </ul>
          </Section>

          <Section
            id="rsi-signals"
            title={s.signalsSection}
            icon="warning"
            description={s.signalsDescription}
          >
            {studio.signals.length === 0 ? (
              <p className={styles.emptyCalm}>
                <Icon name="success" size={18} />
                <span>{s.signalsEmpty}</span>
              </p>
            ) : (
              <ul className={styles.signalList}>
                {studio.signals.map((sig) => (
                  <li key={sig.id} className={styles.signalCard}>
                    <p className={styles.controlTitle}>{sig.code}</p>
                    <span className={`${styles.badge} ${styles.toneWarning}`}>
                      {sig.severity} · {formatNumber(sig.metric)} / {formatNumber(sig.threshold)}
                    </span>
                  </li>
                ))}
              </ul>
            )}
          </Section>
        </>
      )}

      <Section id="rsi-evaluator" title={s.evalSection} icon="agent" description={s.evalDescription}>
        {evalProblem && (
          <InlineAlert
            tone="danger"
            heading={evalProblem.heading}
            action={{ label: s.retry, onClick: () => void handleEvaluate() }}
            {...(evalProblem.requestId ? { requestId: evalProblem.requestId } : {})}
          >
            {evalProblem.detail ? <p>{evalProblem.detail}</p> : null}
          </InlineAlert>
        )}

        <div className={styles.formStack}>
          <div className={styles.field}>
            <label htmlFor={titleId}>{s.titleLabel}</label>
            <input id={titleId} value={title} onChange={(e) => setTitle(e.target.value)} />
          </div>
          <div className={styles.field}>
            <label htmlFor={summaryId}>{s.summaryLabel}</label>
            <textarea id={summaryId} value={summary} onChange={(e) => setSummary(e.target.value)} />
          </div>
          <div className={styles.field}>
            <label htmlFor={targetId}>{s.targetLabel}</label>
            <select
              id={targetId}
              value={target}
              onChange={(e) => setTarget(e.target.value as RsiProposalTarget)}
            >
              {ALL_RSI_TARGETS.map((tgt) => (
                <option key={tgt} value={tgt}>
                  {s.targets[tgt]}
                </option>
              ))}
            </select>
          </div>
          <label className={styles.checkLabel}>
            <input type="checkbox" checked={sameSuite} onChange={(e) => setSameSuite(e.target.checked)} />
            <span>{s.sameSuiteLabel}</span>
          </label>

          <div className={styles.metricsPair}>
            <fieldset className={styles.fieldset}>
              <legend>{s.baselineLegend}</legend>
              {(['cases', 'passed', 'safety_failures', 'latency_ms', 'input_tokens'] as const).map(
                (field) => {
                  const labels = {
                    cases: s.casesLabel,
                    passed: s.passedLabel,
                    safety_failures: s.safetyLabel,
                    latency_ms: s.latencyLabel,
                    input_tokens: s.tokensLabel,
                  };
                  return (
                    <div key={`base-${field}`} className={styles.field}>
                      <label htmlFor={`base-${field}`}>{labels[field]}</label>
                      <input
                        id={`base-${field}`}
                        type="number"
                        value={baseline[field]}
                        onChange={(e) => setBaseline((prev) => ({ ...prev, [field]: e.target.value }))}
                      />
                    </div>
                  );
                },
              )}
            </fieldset>

            <fieldset className={styles.fieldset}>
              <legend>{s.candidateLegend}</legend>
              {(['cases', 'passed', 'safety_failures', 'latency_ms', 'input_tokens'] as const).map(
                (field) => {
                  const labels = {
                    cases: s.casesLabel,
                    passed: s.passedLabel,
                    safety_failures: s.safetyLabel,
                    latency_ms: s.latencyLabel,
                    input_tokens: s.tokensLabel,
                  };
                  return (
                    <div key={`cand-${field}`} className={styles.field}>
                      <label htmlFor={`cand-${field}`}>{labels[field]}</label>
                      <input
                        id={`cand-${field}`}
                        type="number"
                        value={candidate[field]}
                        onChange={(e) => setCandidate((prev) => ({ ...prev, [field]: e.target.value }))}
                      />
                    </div>
                  );
                },
              )}
            </fieldset>
          </div>

          <div className={styles.actionRow}>
            <Button
              variant="primary"
              type="button"
              loading={evaluating}
              disabled={evaluating}
              onClick={() => void handleEvaluate()}
            >
              <Icon name="success" size={16} />
              <span>{evaluating ? s.evaluating : s.evaluate}</span>
            </Button>
          </div>
        </div>
      </Section>

      {evaluation && (
        <Section id="rsi-verdict" title={s.verdictSection} icon="summary" description={s.verdictDescription}>
          <div className={styles.actionRow}>
            <span className={`${styles.badge} ${verdictTone(evaluation.verdict).cls}`}>
              <Icon name={verdictTone(evaluation.verdict).icon} size={14} />
              <span>{s.verdicts[evaluation.verdict]}</span>
            </span>
            <Button
              variant="secondary"
              type="button"
              onClick={() =>
                downloadFile(
                  evaluation.packet_markdown,
                  'text/markdown;charset=utf-8',
                  `rar-rsi-packet-${evaluation.packet_sha256.slice(0, 8)}.md`,
                )
              }
            >
              <Icon name="arrowDown" size={16} />
              <span>{s.downloadMd}</span>
            </Button>
            <Button
              variant="secondary"
              type="button"
              onClick={() =>
                downloadFile(
                  JSON.stringify(evaluation, null, 2),
                  'application/json;charset=utf-8',
                  `rar-rsi-packet-${evaluation.packet_sha256.slice(0, 8)}.json`,
                )
              }
            >
              <Icon name="arrowDown" size={16} />
              <span>{s.downloadJson}</span>
            </Button>
          </div>

          <p className={styles.controlTitle}>{s.reasons[evaluation.reason]}</p>

          {evaluation.violated_control_id && (
            <Note icon="danger">
              {s.violatedControlLabel}: {s.controls[evaluation.violated_control_id]}
            </Note>
          )}

          <dl className={styles.kpiGrid}>
            <div className={styles.kpiCard}>
              <dt className={styles.kpiLabel}>{s.deltaPassed}</dt>
              <dd className={styles.kpiValue}>{formatNumber(evaluation.delta.passed_delta)}</dd>
            </div>
            <div className={styles.kpiCard}>
              <dt className={styles.kpiLabel}>{s.deltaLatency}</dt>
              <dd className={styles.kpiValue}>{formatNumber(evaluation.delta.latency_delta_ms)}</dd>
            </div>
            <div className={styles.kpiCard}>
              <dt className={styles.kpiLabel}>{s.deltaTokens}</dt>
              <dd className={styles.kpiValue}>{formatNumber(evaluation.delta.input_tokens_delta)}</dd>
            </div>
            <div className={styles.kpiCard}>
              <dt className={styles.kpiLabel}>{s.packetHashLabel}</dt>
              <dd className={`${styles.controlTitle} ${styles.mono}`}>
                {evaluation.packet_sha256.slice(0, 16)}
              </dd>
            </div>
          </dl>

          <pre className={styles.packetPre}>{evaluation.packet_markdown}</pre>
        </Section>
      )}
    </Page>
  );
}
