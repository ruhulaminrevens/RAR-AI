import { useCallback, useEffect, useState } from 'react';
import { useParams } from 'react-router';
import type { TaskReportV1 } from '../../../../shared/agent/report';
import { useSession } from '../../app/session';
import { Button } from '../../components/Button';
import { InlineAlert } from '../../components/InlineAlert';
import { Page, PageHeader } from '../../components/Page';
import { Skeleton } from '../../components/Skeleton';
import controls from '../../components/controls.module.css';
import { ApiFailure } from '../../lib/api';
import { useI18n } from '../../lib/i18n';
import { errorKey, type MessageKey } from '../../locales';
import { getReport, reportDownloadPath } from './agentApi';
import { Badge, minutes, useCheckLabel, useToolLabel } from './parts';
import { useCatchUp } from './useCatchUp';
import styles from './agent.module.css';

const OUTCOME_TONE = {
  completed: { tone: 'success', icon: 'success' },
  partial: { tone: 'warning', icon: 'warning' },
  failed: { tone: 'danger', icon: 'danger' },
  unknown: { tone: 'warning', icon: 'warning' },
  cancelled: { tone: 'muted', icon: 'close' },
} as const;

/**
 * TaskReport (docs/03_UI_Spec.md): outcome first, then checks, files created (references
 * to the named computer — never a cloud download), web pages, problems, unknown outcomes
 * and usage. Every value comes from the server's report; the AI's summary is labeled as
 * unverified. Copy and Download are ordinary buttons/links (keyboard reachable).
 */
export function TaskReportView({ report }: { report: TaskReportV1 }) {
  const { t, formatNumber, formatDateTime } = useI18n();
  const toolLabel = useToolLabel();
  const checkLabel = useCheckLabel();
  const [copied, setCopied] = useState<'ok' | 'fail' | null>(null);
  const o = OUTCOME_TONE[report.outcome];

  const copy = async () => {
    try {
      await navigator.clipboard.writeText(JSON.stringify(report, null, 2));
      setCopied('ok');
    } catch {
      setCopied('fail');
    }
  };

  return (
    <div className={styles.column}>
      <p>
        <Badge tone={o.tone} icon={o.icon}>
          {t(`agent.report.outcome.${report.outcome}` as MessageKey)}
        </Badge>
      </p>
      <div>
        <p className={styles.muted}>
          {report.summary_source === 'model' ? t('agent.report.summaryModel') : t('agent.report.summaryCode')}
        </p>
        <p className={styles.command}>{report.summary}</p>
      </div>

      <section aria-labelledby="report-checks">
        <h3 id="report-checks">{t('agent.report.checks')}</h3>
        {report.checks.length === 0 ? (
          <p className={styles.muted}>{t('agent.report.none')}</p>
        ) : (
          <ul className={styles.list}>
            {report.checks.map((c, i) => (
              <li key={`${c.step_id}-${i}`} className={styles.row}>
                <Badge
                  tone={c.result === 'passed' ? 'success' : c.result === 'failed' ? 'danger' : 'warning'}
                  icon={c.result === 'passed' ? 'success' : c.result === 'failed' ? 'danger' : 'warning'}
                >
                  {t(`agent.report.check.${c.result}` as MessageKey)}
                </Badge>
                <span>
                  {t('agent.step.ordinal', { n: formatNumber(c.ordinal) })} · {toolLabel(c.tool_id)} ·{' '}
                  {checkLabel({ type: c.assertion })}
                </span>
              </li>
            ))}
          </ul>
        )}
      </section>

      <section aria-labelledby="report-changes">
        <h3 id="report-changes">{t('agent.report.changes')}</h3>
        {report.changes.length === 0 ? (
          <p className={styles.muted}>{t('agent.report.none')}</p>
        ) : (
          <>
            <p className={styles.muted}>{t('agent.report.changesNote')}</p>
            <ul className={styles.list}>
              {report.changes.map((c) => (
                <li key={`${c.workspace}/${c.relative_path}`}>
                  <p className={styles.target}>
                    {c.workspace} › {c.relative_path}
                  </p>
                  <p className={styles.hash}>SHA-256 {c.sha256}</p>
                  <p className={styles.muted}>{t('agent.report.changeLocal', { device: c.device.name })}</p>
                </li>
              ))}
            </ul>
          </>
        )}
      </section>

      <section aria-labelledby="report-sources">
        <h3 id="report-sources">{t('agent.report.sources')}</h3>
        {report.sources.length === 0 ? (
          <p className={styles.muted}>{t('agent.report.none')}</p>
        ) : (
          <ul className={styles.list}>
            {report.sources.map((s, i) => (
              <li key={`${s.url}-${i}`}>
                <a className={styles.link} href={s.url} target="_blank" rel="noopener noreferrer">
                  {s.title ?? s.url}
                </a>
                {s.final_url && s.final_url !== s.url ? (
                  <p className={styles.muted}>{t('agent.report.sourceFinal', { url: s.final_url })}</p>
                ) : null}
                <p className={styles.muted}>
                  {s.status === 'retrieved' && s.retrieved_at
                    ? formatDateTime(Date.parse(s.retrieved_at))
                    : t('agent.report.sourceFailed')}
                </p>
              </li>
            ))}
          </ul>
        )}
      </section>

      {report.errors.length > 0 ? (
        <section aria-labelledby="report-errors">
          <h3 id="report-errors">{t('agent.report.errors')}</h3>
          <ul className={styles.events}>
            {report.errors.map((e, i) => (
              <li key={`${e.step_id}-${i}`}>{t('agent.step.error', { code: e.code })}</li>
            ))}
          </ul>
        </section>
      ) : null}
      {report.unknowns.length > 0 ? (
        <InlineAlert tone="warning" heading={t('agent.report.unknowns')}>
          <ul className={styles.events}>
            {report.unknowns.map((u) => (
              <li key={u.attempt_id}>{t('agent.step.error', { code: u.reason })}</li>
            ))}
          </ul>
        </InlineAlert>
      ) : null}

      <p className={styles.muted}>
        {t('agent.report.usage', {
          calls: formatNumber(report.usage_estimate.model_calls),
          attempts: formatNumber(report.usage_estimate.tool_attempts),
          minutes: formatNumber(minutes(report.usage_estimate.active_ms)),
        })}
      </p>
      <div className={styles.row}>
        <a className={controls.linkButton} href={reportDownloadPath(report.task_id)} download>
          {t('agent.report.download')}
        </a>
        <Button onClick={() => void copy()}>{t('agent.report.copy')}</Button>
        <span role="status" className={styles.muted}>
          {copied === 'ok' ? t('action.copied') : copied === 'fail' ? t('action.copyFailed') : ''}
        </span>
      </div>
    </div>
  );
}

/** /agent/tasks/:id/report — F12: the report on its own page, or the pending state. */
export function TaskReportPage() {
  const { t } = useI18n();
  const { id = '' } = useParams();
  const { reportFailure } = useSession();
  const [report, setReport] = useState<TaskReportV1 | null>(null);
  const [problem, setProblem] = useState<{ key: MessageKey; pending: boolean } | null>(null);

  // Not ready yet is normal while the task runs: the page keeps asking while it is visible
  // and asks again at once when the tab returns, so a reopened phone catches up.
  const load = useCallback(async () => {
    try {
      const r = await getReport(id);
      setReport(r.report);
      setProblem(null);
    } catch (err: unknown) {
      const notReady = err instanceof ApiFailure && err.code === 'NOT_FOUND';
      if (!notReady) reportFailure(err);
      setProblem({
        key: notReady ? 'agent.report.pending' : errorKey(err instanceof ApiFailure ? err.code : 'UNKNOWN'),
        pending: notReady,
      });
    }
  }, [id, reportFailure]);

  useEffect(() => {
    setReport(null);
    setProblem(null);
    void load();
  }, [load]);

  const waiting = report === null && problem?.pending === true;
  useEffect(() => {
    if (!waiting) return undefined;
    const timer = window.setInterval(() => {
      if (document.visibilityState === 'visible') void load();
    }, 5000);
    return () => window.clearInterval(timer);
  }, [waiting, load]);
  useCatchUp(load, report === null);

  return (
    <Page>
      <PageHeader
        back={{ to: `/agent/tasks/${id}`, label: t('agent.report.back') }}
        title={t('agent.report.heading')}
      />
      <section className={styles.card}>
        {report ? (
          <TaskReportView report={report} />
        ) : problem ? (
          <InlineAlert
            tone={problem.pending ? 'info' : 'danger'}
            heading={t(problem.key)}
            action={{ label: t('action.retry'), onClick: () => void load() }}
          />
        ) : (
          <Skeleton lines={4} />
        )}
      </section>
    </Page>
  );
}
