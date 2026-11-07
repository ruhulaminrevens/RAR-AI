import { useCallback, useEffect, useRef, useState } from 'react';
import { Link, useNavigate, useParams } from 'react-router';
import type { TaskReportV1 } from '../../../../shared/agent/report';
import { AGENT_LIMITS } from '../../../../shared/limits';
import { useSession } from '../../app/session';
import { Button } from '../../components/Button';
import { ConfirmDialog } from '../../components/ConfirmDialog';
import { TextArea } from '../../components/Field';
import { InlineAlert } from '../../components/InlineAlert';
import { Skeleton } from '../../components/Skeleton';
import { ApiFailure } from '../../lib/api';
import { useI18n } from '../../lib/i18n';
import { errorKey, isMessageKey, type MessageKey } from '../../locales';
import {
  cancelTask,
  decideStep,
  deleteTask,
  getEvents,
  getReport,
  getTask,
  resumeTask,
  sendInput,
  TERMINAL,
  type TaskDetail,
  type TaskEvent,
  type TaskStep,
} from './agentApi';
import { minutes, StatusBadge, StepBadge, stepTarget, useCheckLabel, useToolLabel } from './parts';
import { TaskReportView } from './TaskReport';
import { useCatchUp } from './useCatchUp';
import styles from './agent.module.css';

const POLL_MS = 5_000;
const EVENTS_SHOWN = 300;

interface Problem {
  key: MessageKey;
  requestId: string | null;
}
const problemOf = (err: unknown): Problem => ({
  key: errorKey(err instanceof ApiFailure ? err.code : 'UNKNOWN'),
  requestId: err instanceof ApiFailure ? err.requestId : null,
});

function ApprovalCard({
  task,
  step,
  busy,
  onDecide,
}: {
  task: TaskDetail;
  step: TaskStep;
  busy: boolean;
  onDecide: (step: TaskStep, decision: 'approved' | 'rejected') => void;
}) {
  const { t, formatNumber, formatDateTime } = useI18n();
  const approval = step.approval;
  if (!approval) return null;
  if (approval.state === 'approved')
    return (
      <InlineAlert
        tone="success"
        heading={t('agent.approval.approved', {
          time: approval.expires_at ? formatDateTime(approval.expires_at) : '',
        })}
      />
    );
  if (approval.state === 'rejected')
    return <InlineAlert tone="info" heading={t('agent.approval.rejected')} />;
  const stale = approval.state === 'stale';
  const write = step.tool_id === 'files.write_new';
  const missingContent = write && step.content === undefined;
  const sharingKey = `agent.approval.sharing.${step.tool_id}`;
  const headingId = `approval-${step.id}`;
  return (
    <section className={styles.approval} aria-labelledby={headingId}>
      <h3 id={headingId}>{t('agent.approval.heading')}</h3>
      <p className={styles.muted}>{t('agent.approval.body', { device: task.device.name })}</p>
      <p className={styles.target}>{stepTarget(step)}</p>
      {write ? (
        missingContent ? (
          <p>{t('agent.approval.contentMissing')}</p>
        ) : (
          <>
            <p>
              {t('agent.approval.content', {
                bytes: formatNumber(Number((step.args ?? {}).content_bytes ?? 0)),
              })}
            </p>
            <pre className={styles.content}>{step.content}</pre>
          </>
        )
      ) : null}
      {isMessageKey(sharingKey) ? <p>{t(sharingKey, { provider: task.provider_id })}</p> : null}
      <p className={styles.muted}>
        {t('agent.approval.validity', { minutes: formatNumber(minutes(AGENT_LIMITS.approvalTtlMs)) })}
      </p>
      {stale ? <InlineAlert tone="warning" heading={t('agent.approval.stale')} /> : null}
      <div className={styles.row}>
        <Button
          variant="primary"
          disabled={busy || stale || missingContent}
          {...(stale ? { disabledReason: t('agent.approval.stale') } : {})}
          {...(missingContent ? { disabledReason: t('agent.approval.contentMissing') } : {})}
          onClick={() => onDecide(step, 'approved')}
        >
          {t('agent.approval.approve')}
        </Button>
        <Button disabled={busy || stale} onClick={() => onDecide(step, 'rejected')}>
          {t('agent.approval.reject')}
        </Button>
      </div>
    </section>
  );
}

/**
 * /agent/tasks/:id — F09 (docs/02_AppFlow.md, docs/03_UI_Spec.md TaskPlan, StepTimeline,
 * ApprovalCard, TaskReport). Status and Stop come first; the plan with inline approvals,
 * then the report or its pending state, then the activity log. While the task is not
 * final the page polls quietly: focus and scroll stay where they are, and the live region
 * speaks once per status change (and once when an approval is needed).
 */
export function TaskPage() {
  const { t, formatNumber, formatDateTime } = useI18n();
  const { id = '' } = useParams();
  const navigate = useNavigate();
  const { reportFailure } = useSession();
  const toolLabel = useToolLabel();
  const checkLabel = useCheckLabel();

  const [task, setTask] = useState<TaskDetail | null>(null);
  const [events, setEvents] = useState<TaskEvent[]>([]);
  const [report, setReport] = useState<TaskReportV1 | null>(null);
  const [loadedAt, setLoadedAt] = useState<number | null>(null);
  const [stale, setStale] = useState(false);
  const [loadProblem, setLoadProblem] = useState<Problem | null>(null);
  const [problem, setProblem] = useState<Problem | null>(null);
  const [busy, setBusy] = useState(false);
  const [ack, setAck] = useState(false);
  const [input, setInput] = useState('');
  const [notice, setNotice] = useState<string | null>(null);
  const [confirm, setConfirm] = useState<'stop' | 'delete' | null>(null);
  const [announcement, setAnnouncement] = useState('');
  const lastSeq = useRef(0);
  const shown = useRef(false);
  const spoken = useRef<{ status: string | null; approval: boolean }>({ status: null, approval: false });

  const refresh = useCallback(async () => {
    try {
      const detail = await getTask(id);
      shown.current = true;
      setTask(detail);
      setLoadedAt(Date.now());
      setStale(false);
      setLoadProblem(null);
      if (detail.event_seq > lastSeq.current) {
        const page = await getEvents(id, lastSeq.current);
        lastSeq.current = page.next_seq;
        setEvents((current) => [...current, ...page.items].slice(-EVENTS_SHOWN));
      }
      if (detail.report) {
        const r = await getReport(id);
        setReport(r.report);
      }
      // One announcement per change; repeated polls say nothing.
      const waiting = detail.steps.some((s) => s.approval?.state === 'needed');
      if (spoken.current.status !== detail.status) {
        if (spoken.current.status !== null)
          setAnnouncement(
            t('agent.task.announce', { status: t(`agent.status.${detail.status}` as MessageKey) }),
          );
        spoken.current.status = detail.status;
      }
      if (waiting && !spoken.current.approval) setAnnouncement(t('agent.task.announceApproval'));
      spoken.current.approval = waiting;
    } catch (err) {
      if (err instanceof ApiFailure && err.code === 'NOT_FOUND') {
        setLoadProblem(problemOf(err));
        return;
      }
      reportFailure(err);
      // Keep what is shown, labeled as stale (offline or a server problem).
      setStale(true);
      if (!shown.current) setLoadProblem(problemOf(err));
    }
  }, [id, reportFailure, t]);

  useEffect(() => {
    lastSeq.current = 0;
    shown.current = false;
    spoken.current = { status: null, approval: false };
    setEvents([]);
    setReport(null);
    setTask(null);
    void refresh();
  }, [id, refresh]);

  const final = task !== null && TERMINAL.includes(task.status);
  useEffect(() => {
    if (final) return undefined;
    const timer = window.setInterval(() => {
      if (document.visibilityState === 'visible') void refresh();
    }, POLL_MS);
    return () => window.clearInterval(timer);
  }, [final, refresh]);
  useCatchUp(refresh, !final);

  const act = async (fn: () => Promise<unknown>) => {
    setBusy(true);
    setProblem(null);
    try {
      await fn();
      await refresh();
    } catch (err) {
      reportFailure(err);
      setProblem(problemOf(err));
      await refresh();
    } finally {
      setBusy(false);
    }
  };

  if (loadProblem && !task)
    return (
      <div className={styles.page}>
        <p>
          <Link className={styles.link} to="/agent">
            {t('agent.task.back')}
          </Link>
        </p>
        <InlineAlert
          tone="danger"
          heading={t(loadProblem.key)}
          {...(loadProblem.requestId ? { requestId: loadProblem.requestId } : {})}
          action={{ label: t('action.retry'), onClick: () => void refresh() }}
        />
      </div>
    );
  if (!task)
    return (
      <div className={styles.page}>
        <Skeleton lines={5} />
      </div>
    );

  const canStop = ['queued', 'waiting_device', 'running', 'needs_input', 'paused_budget'].includes(
    task.status,
  );
  const budgetUsed =
    task.budget.model_calls >= task.budget.model_calls_max ||
    task.budget.tool_attempts >= task.budget.tool_attempts_max ||
    task.budget.active_ms >= task.budget.active_ms_max;
  const canResume = task.status === 'needs_input' || (task.status === 'paused_budget' && !budgetUsed);
  const unknownSteps = task.steps.some((s) => s.status === 'unknown');
  const canInput = ['queued', 'waiting_device', 'needs_input'].includes(task.status);
  const inputTooLong = [...input].length > AGENT_LIMITS.commandMaxChars;
  const inputValid = input.trim() !== '' && !inputTooLong;

  return (
    <div className={styles.page}>
      <p>
        <Link className={styles.link} to="/agent">
          {t('agent.task.back')}
        </Link>
      </p>
      <div role="status" aria-live="polite" className={styles.srOnly}>
        {announcement}
      </div>

      <section className={styles.card} aria-labelledby="task-heading">
        <div className={styles.row}>
          <h1 id="task-heading" className={styles.taskTitle}>
            {task.title}
          </h1>
          <StatusBadge status={task.status} />
        </div>
        <p className={styles.muted}>
          {t('agent.task.device', {
            name: task.device.name,
            state: t(`agent.connectivity.${task.device.connectivity}` as MessageKey),
          })}
        </p>
        {stale && loadedAt ? (
          <InlineAlert tone="warning" heading={t('agent.task.stale', { time: formatDateTime(loadedAt) })} />
        ) : null}
        {problem ? (
          <InlineAlert
            tone="danger"
            heading={t(problem.key)}
            {...(problem.requestId ? { requestId: problem.requestId } : {})}
          />
        ) : null}
        {task.reconciliation_required ? (
          <InlineAlert tone="warning" heading={t('agent.task.reconcileHeading')}>
            <p>{t('agent.task.reconcileBody', { name: task.device.name })}</p>
            {task.status === 'needs_input' ? (
              <label className={styles.checkbox}>
                <input type="checkbox" checked={ack} onChange={(e) => setAck(e.target.checked)} />
                <span>{t('agent.task.reconcileAck')}</span>
              </label>
            ) : null}
          </InlineAlert>
        ) : null}
        {task.status === 'paused_budget' && budgetUsed ? (
          <InlineAlert tone="warning" heading={t('agent.task.budgetPaused')} />
        ) : null}
        {task.status === 'paused_budget' && !budgetUsed ? (
          <InlineAlert tone="warning" heading={t('agent.task.quotaPaused')}>
            <p>{t('agent.task.quotaPausedBody')}</p>
          </InlineAlert>
        ) : null}
        <p className={styles.muted}>
          {t('agent.budget.used', {
            calls: formatNumber(task.budget.model_calls),
            callsMax: formatNumber(task.budget.model_calls_max),
            attempts: formatNumber(task.budget.tool_attempts),
            attemptsMax: formatNumber(task.budget.tool_attempts_max),
            minutes: formatNumber(minutes(task.budget.active_ms)),
            minutesMax: formatNumber(minutes(task.budget.active_ms_max)),
          })}
        </p>
        <div className={styles.row}>
          {canStop ? (
            <Button variant="danger" disabled={busy} onClick={() => setConfirm('stop')}>
              {t('agent.task.stop')}
            </Button>
          ) : null}
          {canResume ? (
            <Button
              variant="primary"
              disabled={busy || (task.reconciliation_required && !ack)}
              {...(task.reconciliation_required && !ack
                ? { disabledReason: t('agent.task.reconcileAck') }
                : {})}
              onClick={() =>
                void act(() => resumeTask(task.id, task.revision, task.reconciliation_required && ack))
              }
            >
              {t('agent.task.resume')}
            </Button>
          ) : null}
          {final ? (
            <>
              <Link className={styles.link} to="/agent" state={{ command: task.command }}>
                {t('agent.task.retryNew')}
              </Link>
              <Button variant="danger" disabled={busy} onClick={() => setConfirm('delete')}>
                {t('agent.task.delete')}
              </Button>
            </>
          ) : null}
          <Button disabled={busy} onClick={() => void refresh()}>
            {t('action.refresh')}
          </Button>
        </div>
        <div>
          <p className={styles.muted}>{t('agent.task.command')}</p>
          <p className={styles.command}>{task.command}</p>
        </div>
        {task.owner_input ? (
          <div>
            <p className={styles.muted}>
              {t('agent.input.current', { time: formatDateTime(task.owner_input_at ?? task.updated_at) })}
            </p>
            <p className={styles.command}>{task.owner_input}</p>
          </div>
        ) : null}
      </section>

      {canInput ? (
        <form
          className={styles.card}
          aria-labelledby="input-heading"
          onSubmit={(e) => {
            e.preventDefault();
            if (!inputValid || task.reconciliation_required) return;
            void act(async () => {
              await sendInput(task.id, task.revision, input);
              setInput('');
              setNotice(t('agent.input.sent'));
            });
          }}
        >
          <h2 id="input-heading">{t('agent.input.heading')}</h2>
          <TextArea
            label={t('agent.input.label')}
            hint={t('agent.input.hint', {
              count: formatNumber([...input].length),
              max: formatNumber(AGENT_LIMITS.commandMaxChars),
            })}
            {...(inputTooLong ? { error: t('error.VALIDATION') } : {})}
            rows={3}
            value={input}
            onChange={(e) => setInput(e.target.value)}
          />
          {notice ? <InlineAlert tone="success" heading={notice} /> : null}
          <div className={styles.row}>
            <Button
              type="submit"
              disabled={busy || !inputValid || task.reconciliation_required}
              {...(task.reconciliation_required ? { disabledReason: t('agent.input.reconcileFirst') } : {})}
            >
              {t('agent.input.send')}
            </Button>
          </div>
        </form>
      ) : null}

      <div className={styles.columns}>
        <div className={styles.column}>
          <section className={styles.card} aria-labelledby="plan-heading">
            <h2 id="plan-heading">{t('agent.plan.heading')}</h2>
            {task.steps.length === 0 ? (
              <p className={styles.muted}>{t('agent.plan.empty')}</p>
            ) : (
              <ol className={styles.steps}>
                {task.steps.map((step) => (
                  <li key={step.id} className={styles.step}>
                    <div className={styles.stepHead}>
                      <p className={styles.stepTitle}>
                        {t('agent.step.ordinal', { n: formatNumber(step.ordinal) })} ·{' '}
                        {toolLabel(step.tool_id)}
                      </p>
                      <StepBadge status={step.status} />
                    </div>
                    <p className={styles.target}>{stepTarget(step)}</p>
                    {step.checks.length > 0 ? (
                      <p className={styles.muted}>
                        {t('agent.step.checks', { list: step.checks.map(checkLabel).join(', ') })}
                      </p>
                    ) : null}
                    {step.error_code ? (
                      <p className={styles.muted}>{t('agent.step.error', { code: step.error_code })}</p>
                    ) : null}
                    <p className={styles.muted}>
                      {formatDateTime(step.attempt?.finished_at ?? step.updated_at)}
                    </p>
                    {step.status === 'proposed' ? (
                      <ApprovalCard
                        task={task}
                        step={step}
                        busy={busy}
                        onDecide={(s, decision) => void act(() => decideStep(task.id, s, decision))}
                      />
                    ) : null}
                  </li>
                ))}
              </ol>
            )}
            {unknownSteps && !task.reconciliation_required ? (
              <p className={styles.muted}>{t('agent.step.state.unknown')}</p>
            ) : null}
          </section>
        </div>
        <div className={styles.column}>
          <section className={styles.card} aria-labelledby="report-heading">
            <h2 id="report-heading">{t('agent.report.heading')}</h2>
            {report ? (
              <>
                <TaskReportView report={report} />
                <Link className={styles.link} to={`/agent/tasks/${task.id}/report`}>
                  {t('agent.report.open')}
                </Link>
              </>
            ) : (
              <p className={styles.muted}>{t('agent.report.pending')}</p>
            )}
          </section>
          <section className={styles.card} aria-labelledby="events-heading">
            <details>
              <summary className={styles.summary}>
                <h2 id="events-heading" className={styles.summaryHeading}>
                  {t('agent.events.heading')}
                </h2>
              </summary>
              {task.event_seq > events.length ? (
                <p className={styles.muted}>
                  {t('agent.events.truncated', {
                    shown: formatNumber(events.length),
                    total: formatNumber(task.event_seq),
                  })}
                </p>
              ) : null}
              <ol className={styles.events}>
                {events.map((e) => {
                  const key = `agent.event.${e.kind}`;
                  return (
                    <li key={e.seq}>
                      {isMessageKey(key) ? t(key) : t('agent.event.other')} · {formatDateTime(e.created_at)}
                    </li>
                  );
                })}
              </ol>
            </details>
          </section>
        </div>
      </div>

      <ConfirmDialog
        open={confirm === 'stop'}
        heading={t('agent.task.stopConfirm')}
        description={t('agent.task.stopBody')}
        confirmLabel={t('agent.task.stop')}
        destructive
        busy={busy}
        onCancel={() => setConfirm(null)}
        onConfirm={() => {
          setConfirm(null);
          void act(() => cancelTask(task.id, task.revision));
        }}
      />
      <ConfirmDialog
        open={confirm === 'delete'}
        heading={t('agent.task.deleteConfirm')}
        description={t('agent.task.deleteBody')}
        confirmLabel={t('agent.task.delete')}
        destructive
        busy={busy}
        onCancel={() => setConfirm(null)}
        onConfirm={() => {
          setConfirm(null);
          setBusy(true);
          deleteTask(task.id, task.revision).then(
            () => void navigate('/agent'),
            (err: unknown) => {
              setBusy(false);
              reportFailure(err);
              setProblem(problemOf(err));
            },
          );
        }}
      />
    </div>
  );
}
