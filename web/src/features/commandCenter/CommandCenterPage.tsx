import { useCallback, useEffect, useRef, useState } from 'react';
import { Link } from 'react-router';
import type {
  CommandCenterSummary,
  RsiSignalSeverity,
  WorkspaceStatus,
  WorkspaceStatusLevel,
} from '../../../../shared/commandCenter/summary';
import { useSession } from '../../app/session';
import { Button } from '../../components/Button';
import { Icon, type IconName } from '../../components/Icon';
import { InlineAlert } from '../../components/InlineAlert';
import { Note, Page, PageHeader, Section } from '../../components/Page';
import { Skeleton } from '../../components/Skeleton';
import { ApiFailure, apiJson } from '../../lib/api';
import { useI18n } from '../../lib/i18n';
import { errorKey } from '../../locales';
import styles from './commandCenter.module.css';
import { interpolate, useCommandCenterText } from './text';

interface ProblemState {
  heading: string;
  requestId: string | null;
}

function workspaceTone(status: WorkspaceStatusLevel): { icon: IconName; cls: string } {
  switch (status) {
    case 'ready':
      return { icon: 'success', cls: styles.toneSuccess ?? '' };
    case 'attention':
      return { icon: 'warning', cls: styles.toneWarning ?? '' };
    case 'blocked':
      return { icon: 'danger', cls: styles.toneDanger ?? '' };
    case 'idle':
      return { icon: 'info', cls: styles.toneInfo ?? '' };
    case 'not_configured':
      return { icon: 'info', cls: styles.toneMuted ?? '' };
  }
}

function severityTone(severity: RsiSignalSeverity): { icon: IconName; cls: string } {
  switch (severity) {
    case 'critical':
      return { icon: 'danger', cls: styles.toneDanger ?? '' };
    case 'high':
      return { icon: 'warning', cls: styles.toneWarning ?? '' };
    case 'medium':
      return { icon: 'warning', cls: styles.toneWarning ?? '' };
    case 'info':
      return { icon: 'info', cls: styles.toneInfo ?? '' };
  }
}

export function CommandCenterPage() {
  const s = useCommandCenterText();
  const { t, formatDateTime, formatNumber } = useI18n();
  const { reportFailure } = useSession();

  const [summary, setSummary] = useState<CommandCenterSummary | null>(null);
  const [loading, setLoading] = useState(true);
  const [problem, setProblem] = useState<ProblemState | null>(null);

  const alive = useRef(true);
  const loadSequence = useRef(0);

  useEffect(() => {
    alive.current = true;
    return () => {
      alive.current = false;
    };
  }, []);

  const onFailure = useCallback(
    (err: unknown) => {
      reportFailure(err);
      if (alive.current) {
        setProblem({
          heading: t(errorKey(err instanceof ApiFailure ? err.code : 'UNKNOWN')),
          requestId: err instanceof ApiFailure ? err.requestId : null,
        });
      }
    },
    [reportFailure, t],
  );

  const load = useCallback(async () => {
    const seq = ++loadSequence.current;
    setLoading(true);
    setProblem(null);
    try {
      const data = await apiJson<CommandCenterSummary>('/api/v1/admin/command-center');
      if (alive.current && seq === loadSequence.current) {
        setSummary(data);
      }
    } catch (err) {
      if (alive.current && seq === loadSequence.current) {
        onFailure(err);
      }
    } finally {
      if (alive.current && seq === loadSequence.current) {
        setLoading(false);
      }
    }
  }, [onFailure]);

  useEffect(() => {
    void load();
  }, [load]);

  const workspaceDetail = (ws: WorkspaceStatus, data: CommandCenterSummary): string => {
    const { decisions, tasks, devices, children, knowledge, memories, models } = data.telemetry;
    switch (ws.id) {
      case 'decisions':
        return interpolate(s.workspaceDetailDecisions, {
          total: formatNumber(decisions.total),
          review: formatNumber(decisions.review_required),
        });
      case 'agent':
        return interpolate(s.workspaceDetailAgent, {
          active: formatNumber(tasks.active),
          online: formatNumber(devices.online),
          devices: formatNumber(devices.active),
        });
      case 'children':
        return interpolate(s.workspaceDetailChildren, {
          enabled: formatNumber(children.enabled),
          total: formatNumber(children.total),
          used: formatNumber(children.used_today),
        });
      case 'memory_knowledge':
        return interpolate(s.workspaceDetailMemory, {
          notes: formatNumber(memories.note_count),
          knowledge: formatNumber(knowledge.total),
        });
      case 'model_governance':
        return interpolate(s.workspaceDetailModels, {
          catalog: formatNumber(models.catalog_total),
          runs: formatNumber(models.eval_runs),
        });
    }
  };

  const workspaceRouteMap = (data: CommandCenterSummary) =>
    new Map(data.workspaces.map((ws) => [ws.id, ws.route]));

  return (
    <Page wide>
      <PageHeader
        title={s.title}
        description={s.description}
        actions={
          <Button variant="secondary" loading={loading} disabled={loading} onClick={() => void load()}>
            <Icon name="refresh" size={16} />
            <span>{loading ? s.refreshing : s.refresh}</span>
          </Button>
        }
      />

      <div className={styles.metaBar}>
        <Note icon="info">{s.standingNote}</Note>
        {summary && (
          <span className={styles.timestamp}>
            {s.generatedAt}: {formatDateTime(summary.generated_at)}
          </span>
        )}
      </div>

      {problem && (
        <InlineAlert
          tone="danger"
          heading={problem.heading}
          action={{ label: s.retry, onClick: () => void load() }}
          {...(problem.requestId ? { requestId: problem.requestId } : {})}
        />
      )}

      {loading && !summary && <Skeleton lines={6} />}

      {summary && (
        <>
          <Section id="command-center-kpis" title={s.kpiSection} icon="data" description={s.kpiDescription}>
            <dl className={styles.kpiGrid}>
              <div className={styles.kpiCard}>
                <dt className={styles.kpiLabel}>{s.kpiDecisions}</dt>
                <dd className={styles.kpiValue}>{formatNumber(summary.telemetry.decisions.total)}</dd>
                <dd className={styles.kpiSub}>
                  {formatNumber(summary.telemetry.decisions.review_required)} {s.kpiReviewSuffix}
                </dd>
              </div>

              <div className={styles.kpiCard}>
                <dt className={styles.kpiLabel}>{s.kpiTasks}</dt>
                <dd className={styles.kpiValue}>{formatNumber(summary.telemetry.tasks.active)}</dd>
                <dd className={styles.kpiSub}>
                  {formatNumber(summary.telemetry.tasks.waiting_approvals)} {s.kpiWaitingSuffix}
                </dd>
              </div>

              <div className={styles.kpiCard}>
                <dt className={styles.kpiLabel}>{s.kpiDevices}</dt>
                <dd className={styles.kpiValue}>{formatNumber(summary.telemetry.devices.online)}</dd>
                <dd className={styles.kpiSub}>
                  {formatNumber(summary.telemetry.devices.active)} {s.kpiDevicesTotalSuffix}
                </dd>
              </div>

              <div className={styles.kpiCard}>
                <dt className={styles.kpiLabel}>{s.kpiChildren}</dt>
                <dd className={styles.kpiValue}>{formatNumber(summary.telemetry.children.enabled)}</dd>
                <dd className={styles.kpiSub}>
                  {formatNumber(summary.telemetry.children.used_today)} {s.kpiChildrenUsageSuffix}
                </dd>
              </div>

              <div className={styles.kpiCard}>
                <dt className={styles.kpiLabel}>{s.kpiKnowledge}</dt>
                <dd className={styles.kpiValue}>
                  {formatNumber(
                    summary.telemetry.knowledge.total +
                      summary.telemetry.memories.note_count +
                      (summary.telemetry.memories.has_profile ? 1 : 0),
                  )}
                </dd>
                <dd className={styles.kpiSub}>
                  {formatNumber(summary.telemetry.knowledge.shared)} {s.kpiKnowledgeSharedSuffix}
                </dd>
              </div>

              <div className={styles.kpiCard}>
                <dt className={styles.kpiLabel}>{s.kpiModels}</dt>
                <dd className={styles.kpiValue}>{formatNumber(summary.telemetry.models.eval_runs)}</dd>
                <dd className={styles.kpiSub}>
                  {formatNumber(summary.telemetry.models.catalog_total)} {s.kpiCatalogSuffix}
                </dd>
              </div>
            </dl>
          </Section>

          <Section
            id="command-center-safety"
            title={s.boundarySection}
            icon="success"
            description={s.boundaryDescription}
          >
            <ul className={styles.boundaryList}>
              {[
                {
                  key: s.boundaryAuthorization,
                  val: summary.safety_boundary.authorization ? s.valYes : s.valDisabled,
                },
                {
                  key: s.boundaryExecution,
                  val:
                    summary.safety_boundary.execution === 'NOT_RUN'
                      ? s.valNotRun
                      : summary.safety_boundary.execution,
                },
                {
                  key: s.boundaryZeroAi,
                  val: summary.safety_boundary.zero_ai_calls ? s.valEnforced : s.valNo,
                },
                {
                  key: s.boundaryReadOnly,
                  val: summary.safety_boundary.read_only ? s.valEnforced : s.valNo,
                },
                {
                  key: s.boundaryP3Blocked,
                  val: summary.safety_boundary.p3_egress_blocked ? s.valBlocked : s.valNo,
                },
                {
                  key: s.boundaryOwnerOnly,
                  val: summary.safety_boundary.owner_only ? s.valEnforced : s.valNo,
                },
                {
                  key: s.boundaryMaxRoles,
                  val: formatNumber(summary.safety_boundary.max_sequential_roles),
                },
                {
                  key: s.boundaryAutoPolicy,
                  val: summary.safety_boundary.auto_policy_mutation ? s.valYes : s.valDisabled,
                },
                {
                  key: s.boundaryAutoDeploy,
                  val: summary.safety_boundary.auto_deploy ? s.valYes : s.valDisabled,
                },
              ].map((item) => (
                <li key={item.key} className={styles.boundaryItem}>
                  <span className={styles.boundaryKey}>
                    <Icon name="success" size={16} />
                    <span>{item.key}</span>
                  </span>
                  <span className={styles.boundaryVal}>{item.val}</span>
                </li>
              ))}
            </ul>
          </Section>

          <Section
            id="command-center-workspaces"
            title={s.workspacesSection}
            icon="summary"
            description={s.workspacesDescription}
          >
            <div className={styles.workspaceGrid}>
              {summary.workspaces.map((ws) => {
                const tone = workspaceTone(ws.status);
                return (
                  <article key={ws.id} className={styles.workspaceCard}>
                    <div className={styles.workspaceHead}>
                      <h3 className={styles.workspaceName}>{s.workspaceNames[ws.id]}</h3>
                      <span className={`${styles.badge} ${tone.cls}`}>
                        <Icon name={tone.icon} size={14} />
                        <span>{s.workspaceStatus[ws.status]}</span>
                      </span>
                    </div>
                    <p className={styles.workspaceDetail}>{workspaceDetail(ws, summary)}</p>
                    <Link to={ws.route} className={styles.workspaceLink}>
                      {s.openWorkspace}
                    </Link>
                  </article>
                );
              })}
            </div>
          </Section>

          <Section
            id="command-center-signals"
            title={s.signalsSection}
            icon="warning"
            description={s.signalsDescription}
          >
            {summary.signals.length === 0 ? (
              <p className={styles.emptyCalm}>
                <Icon name="success" size={18} />
                <span>{s.signalsEmpty}</span>
              </p>
            ) : (
              <ul className={styles.signalList}>
                {summary.signals.map((sig) => {
                  const tone = severityTone(sig.severity);
                  const route = workspaceRouteMap(summary).get(sig.workspace) ?? '/settings';
                  const isLatency = sig.code === 'EVAL_LATENCY_P95_HIGH';
                  return (
                    <li key={sig.id} className={styles.signalCard}>
                      <div className={styles.signalTop}>
                        <div className={styles.signalTitleWrap}>
                          <span className={`${styles.badge} ${tone.cls}`}>
                            <Icon name={tone.icon} size={14} />
                            <span>{s.severity[sig.severity]}</span>
                          </span>
                          <h3 className={styles.signalTitle}>{s.signalTitle[sig.code]}</h3>
                        </div>
                        <span className={`${styles.badge} ${styles.toneMuted}`}>
                          <Icon name="info" size={14} />
                          <span>{s.reviewOnlyBadge}</span>
                        </span>
                      </div>
                      <p className={styles.signalHint}>{s.signalHint[sig.action_hint_key]}</p>
                      <div className={styles.signalFooter}>
                        <div className={styles.signalMetrics}>
                          <span>
                            {s.metricLabel}: {formatNumber(sig.metric)}
                            {isLatency ? ` ${s.msUnit}` : ''}
                          </span>
                          <span>
                            {s.thresholdLabel}: {formatNumber(sig.threshold)}
                            {isLatency ? ` ${s.msUnit}` : ''}
                          </span>
                        </div>
                        <Link to={route} className={styles.workspaceLink}>
                          {s.workspaceNames[sig.workspace]}
                        </Link>
                      </div>
                    </li>
                  );
                })}
              </ul>
            )}
          </Section>

          <Section
            id="command-center-evals"
            title={s.evalsSection}
            icon="computer"
            description={s.evalsDescription}
          >
            {summary.telemetry.models.latest_evals.length === 0 ? (
              <p className={styles.emptyCalm}>
                <Icon name="info" size={18} />
                <span>{s.evalsEmpty}</span>
              </p>
            ) : (
              <div className={styles.tableWrap} role="region" aria-label={s.evalsCaption} tabIndex={0}>
                <table className={styles.evalTable} aria-label={s.evalsCaption}>
                  <thead>
                    <tr>
                      <th scope="col">{s.colProvider}</th>
                      <th scope="col">{s.colModel}</th>
                      <th scope="col">{s.colTaskClass}</th>
                      <th scope="col">{s.colScore}</th>
                      <th scope="col">{s.colFailures}</th>
                      <th scope="col">{s.colErrors}</th>
                      <th scope="col">{s.colP95}</th>
                      <th scope="col">{s.colRunAt}</th>
                    </tr>
                  </thead>
                  <tbody>
                    {summary.telemetry.models.latest_evals.map((ev, index) => (
                      <tr key={`${ev.provider_id}-${ev.model_id}-${ev.run_at}-${index}`}>
                        <td>{ev.provider_id}</td>
                        <td className={styles.monoCell}>{ev.model_id}</td>
                        <td>{ev.task_class === 'technical' ? s.taskClassTechnical : s.taskClassBangla}</td>
                        <td>{formatNumber(ev.score)}</td>
                        <td>{formatNumber(ev.failures)}</td>
                        <td>{formatNumber(ev.provider_errors)}</td>
                        <td>{ev.p95_ms === null ? s.noneDash : `${formatNumber(ev.p95_ms)} ${s.msUnit}`}</td>
                        <td>{formatDateTime(ev.run_at)}</td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            )}
          </Section>
        </>
      )}
    </Page>
  );
}
