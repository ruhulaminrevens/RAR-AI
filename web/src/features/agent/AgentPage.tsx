import { useCallback, useEffect, useMemo, useState } from 'react';
import { Link, useLocation, useNavigate } from 'react-router';
import type { DeviceView } from '../../../../shared/contracts/devices';
import type { ModelEntry } from '../../../../shared/contracts/models';
import { AGENT_LIMITS } from '../../../../shared/limits';
import { useSession } from '../../app/session';
import { Button } from '../../components/Button';
import { Select, TextArea } from '../../components/Field';
import { Icon } from '../../components/Icon';
import { InlineAlert } from '../../components/InlineAlert';
import { Page, PageHeader, Section, SectionFooter } from '../../components/Page';
import { Skeleton } from '../../components/Skeleton';
import { ApiFailure } from '../../lib/api';
import { useI18n } from '../../lib/i18n';
import { errorKey, type MessageKey } from '../../locales';
import {
  createTask,
  devicePolicy,
  listDevices,
  listModels,
  listTasks,
  type DevicePolicy,
  type TaskSummary,
} from './agentApi';
import { minutes, StatusBadge, useToolLabel } from './parts';
import { useCatchUp } from './useCatchUp';
import styles from './agent.module.css';

interface Problem {
  key: MessageKey;
  requestId: string | null;
}
const problemOf = (err: unknown): Problem => ({
  key: errorKey(err instanceof ApiFailure ? err.code : 'UNKNOWN'),
  requestId: err instanceof ApiFailure ? err.requestId : null,
});

const ONLINE_MS = 120_000;

export function BudgetSummary() {
  const { t, formatNumber } = useI18n();
  return (
    <>
      {t('agent.budget.line', {
        calls: formatNumber(AGENT_LIMITS.maxModelCallsPerTask),
        attempts: formatNumber(AGENT_LIMITS.maxToolAttemptsPerTask),
        minutes: formatNumber(minutes(AGENT_LIMITS.maxActiveMsPerTask)),
      })}
    </>
  );
}

/**
 * /agent — F08 (docs/02_AppFlow.md, docs/03_UI_Spec.md TaskComposer/TaskList). The owner
 * writes a command, picks the computer, its workspace and an Agent-verified model, and
 * presses Create task: the only control on this page that queues work. An offline computer
 * stays selectable (the task waits); a revoked one is not offered.
 */
export function AgentPage() {
  const { t, formatDateTime, formatNumber } = useI18n();
  const { reportFailure } = useSession();
  const navigate = useNavigate();
  const toolLabel = useToolLabel();

  const [devices, setDevices] = useState<DeviceView[] | null>(null);
  const [allDevices, setAllDevices] = useState<DeviceView[]>([]);
  const [models, setModels] = useState<ModelEntry[]>([]);
  const [tasks, setTasks] = useState<TaskSummary[] | null>(null);
  const [problem, setProblem] = useState<Problem | null>(null);
  const [loadProblem, setLoadProblem] = useState<Problem | null>(null);

  const location = useLocation();
  // "Start again as a new task" carries the old command (an explicit new task, never a rerun).
  const [command, setCommand] = useState(() => {
    const state = location.state as { command?: unknown } | null;
    return typeof state?.command === 'string' ? state.command : '';
  });
  const [deviceId, setDeviceId] = useState('');
  const [workspaceId, setWorkspaceId] = useState('');
  const [modelKey, setModelKey] = useState('');
  const [policy, setPolicy] = useState<DevicePolicy | null>(null);
  const [busy, setBusy] = useState(false);
  const [requestId, setRequestId] = useState(() => crypto.randomUUID());

  const load = useCallback(async () => {
    try {
      const [d, m, l] = await Promise.all([listDevices(), listModels(), listTasks()]);
      setAllDevices(d.items);
      setDevices(d.items.filter((x) => x.status === 'active'));
      setModels(m.models.filter((x) => x.modes?.includes('agent')));
      setTasks(l.items);
      setLoadProblem(null);
    } catch (err) {
      reportFailure(err);
      setLoadProblem(problemOf(err));
    }
  }, [reportFailure]);

  useEffect(() => {
    void load();
  }, [load]);
  useCatchUp(load, true);

  // Defaults: the first computer, its first workspace, the first Agent model.
  useEffect(() => {
    const first = devices?.[0];
    if (first && !devices.some((d) => d.id === deviceId)) setDeviceId(first.id);
  }, [devices, deviceId]);
  useEffect(() => {
    const first = models[0];
    if (first && !models.some((m) => `${m.provider_id}:${m.id}` === modelKey))
      setModelKey(`${first.provider_id}:${first.id}`);
  }, [models, modelKey]);

  const device = devices?.find((d) => d.id === deviceId) ?? null;
  useEffect(() => {
    if (!device) return undefined;
    let alive = true;
    setPolicy(null);
    devicePolicy(device.id).then(
      (p) => alive && setPolicy(p),
      (err: unknown) => {
        if (alive) setProblem(problemOf(err));
      },
    );
    return () => {
      alive = false;
    };
  }, [device]);

  // Workspaces offered by the computer and granted in the server policy.
  const workspaces = useMemo(() => {
    const offered = policy?.manifest?.workspaces ?? device?.workspaces ?? [];
    const granted = new Set((policy?.rules?.workspaces ?? []).map((w) => w.id));
    return offered.filter((w) => granted.has(w.id));
  }, [policy, device]);
  useEffect(() => {
    if (!workspaces.some((w) => w.id === workspaceId)) setWorkspaceId(workspaces[0]?.id ?? '');
  }, [workspaces, workspaceId]);

  const capabilities = useMemo(() => {
    const tools = policy?.manifest?.tools ?? [];
    const webAllowed = (policy?.rules?.web_origins ?? []).length > 0;
    return tools.filter(
      (id) =>
        id !== 'project.run_recipe' &&
        (id !== 'web.read_public' || webAllowed) &&
        (id === 'web.read_public' || workspaces.length > 0),
    );
  }, [policy, workspaces]);

  const offline =
    device !== null && (device.last_seen_at === null || Date.now() - device.last_seen_at > ONLINE_MS);
  const trimmed = command.trim();
  const commandTooLong = [...command].length > AGENT_LIMITS.commandMaxChars;
  const blockReason: MessageKey | null =
    devices !== null && devices.length === 0
      ? 'agent.composer.noDevice'
      : models.length === 0
        ? 'agent.composer.noModel'
        : policy !== null && (capabilities.length === 0 || workspaceId === '')
          ? 'agent.composer.noCapabilities'
          : null;

  const submit = async (event: React.FormEvent) => {
    event.preventDefault();
    if (busy || !device || !policy || blockReason || trimmed === '' || commandTooLong) return;
    const [providerId, ...rest] = modelKey.split(':');
    setBusy(true);
    setProblem(null);
    try {
      const created = await createTask({
        request_id: requestId,
        command,
        device_id: device.id,
        workspace_id: workspaceId,
        provider_id: providerId ?? '',
        model_id: rest.join(':'),
        expected_policy_revision: policy.revision,
      });
      setRequestId(crypto.randomUUID());
      setCommand('');
      void navigate(`/agent/tasks/${created.id}`);
    } catch (err) {
      reportFailure(err);
      setProblem(problemOf(err));
      // A different request (VALIDATION etc.) may be retried with the same ID safely;
      // the server answers an identical retry with the task it already created.
    } finally {
      setBusy(false);
    }
  };

  return (
    <Page>
      <PageHeader title={t('agent.title')} description={t('agent.intro')} />
      {loadProblem ? (
        <InlineAlert
          tone="danger"
          heading={t(loadProblem.key)}
          {...(loadProblem.requestId ? { requestId: loadProblem.requestId } : {})}
          action={{ label: t('action.retry'), onClick: () => void load() }}
        />
      ) : null}

      <Section
        id="composer-heading"
        icon="plus"
        title={t('agent.composer.heading')}
        onSubmit={(e) => void submit(e)}
      >
        {devices === null ? (
          <Skeleton lines={3} />
        ) : (
          <>
            <TextArea
              label={t('agent.composer.command')}
              hint={t('agent.composer.commandHint', {
                count: formatNumber([...command].length),
                max: formatNumber(AGENT_LIMITS.commandMaxChars),
              })}
              {...(commandTooLong ? { error: t('error.VALIDATION') } : {})}
              rows={2}
              value={command}
              onChange={(e) => setCommand(e.target.value)}
            />
            <div className={styles.grid}>
              {devices.length > 0 ? (
                <Select
                  label={t('agent.composer.device')}
                  value={deviceId}
                  onChange={(e) => setDeviceId(e.target.value)}
                >
                  {devices.map((d) => (
                    <option key={d.id} value={d.id}>
                      {d.name}
                    </option>
                  ))}
                </Select>
              ) : null}
              {workspaces.length > 0 ? (
                <Select
                  label={t('agent.composer.workspace')}
                  value={workspaceId}
                  onChange={(e) => setWorkspaceId(e.target.value)}
                >
                  {workspaces.map((w) => (
                    <option key={w.id} value={w.id}>
                      {w.label}
                    </option>
                  ))}
                </Select>
              ) : null}
              {models.length > 0 ? (
                <Select
                  label={t('agent.composer.model')}
                  value={modelKey}
                  onChange={(e) => setModelKey(e.target.value)}
                >
                  {models.map((m) => (
                    <option key={`${m.provider_id}:${m.id}`} value={`${m.provider_id}:${m.id}`}>
                      {m.label}
                    </option>
                  ))}
                </Select>
              ) : null}
            </div>
            {capabilities.length > 0 ? (
              <div className={styles.row}>
                <p className={styles.muted}>{t('agent.composer.capabilities')}</p>
                <ul className={styles.chips}>
                  {capabilities.map((c) => (
                    <li key={c} className={styles.chip}>
                      {toolLabel(c)}
                    </li>
                  ))}
                </ul>
              </div>
            ) : null}
            {device?.local_stop ? (
              <InlineAlert tone="warning" heading={t('agent.composer.localStop', { name: device.name })} />
            ) : offline && device ? (
              <InlineAlert tone="info" heading={t('agent.composer.waitDevice', { name: device.name })} />
            ) : null}
            {blockReason ? (
              <InlineAlert tone="info" heading={t(blockReason)}>
                {blockReason === 'agent.composer.noDevice' ? (
                  <Link className={styles.link} to="/devices">
                    {t('devices.pair.heading')}
                  </Link>
                ) : blockReason === 'agent.composer.noCapabilities' && device ? (
                  <Link className={styles.link} to={`/devices/${device.id}/permissions`}>
                    {t('devices.card.permissions')}
                  </Link>
                ) : null}
              </InlineAlert>
            ) : null}
            {problem ? (
              <InlineAlert
                tone="danger"
                heading={t(problem.key)}
                {...(problem.requestId ? { requestId: problem.requestId } : {})}
              />
            ) : null}
            <SectionFooter note={<BudgetSummary />}>
              <Button
                type="submit"
                variant="primary"
                loading={busy}
                disabled={busy || blockReason !== null || trimmed === '' || commandTooLong || policy === null}
                {...(blockReason ? { disabledReason: t(blockReason) } : {})}
              >
                {busy ? t('agent.composer.creating') : t('agent.composer.create')}
              </Button>
            </SectionFooter>
          </>
        )}
      </Section>

      <Section
        id="tasks-heading"
        icon="history"
        title={t('agent.list.heading')}
        actions={
          <Button iconOnly aria-label={t('action.refresh')} onClick={() => void load()}>
            <Icon name="refresh" />
          </Button>
        }
      >
        {tasks === null ? (
          <Skeleton lines={3} />
        ) : tasks.length === 0 ? (
          <p className={styles.muted}>{t('agent.list.empty')}</p>
        ) : (
          <ul className={styles.rows}>
            {tasks.map((task) => (
              <li key={task.id} className={styles.taskCard}>
                <div className={styles.taskText}>
                  <p className={styles.taskTitle}>
                    <Link className={styles.link} to={`/agent/tasks/${task.id}`}>
                      {task.title}
                    </Link>
                  </p>
                  <p className={styles.muted}>
                    {allDevices.find((d) => d.id === task.device_id)?.name ?? ''} ·{' '}
                    {formatDateTime(task.updated_at)}
                  </p>
                </div>
                <StatusBadge status={task.status} />
              </li>
            ))}
          </ul>
        )}
      </Section>
    </Page>
  );
}
