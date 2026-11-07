import { Icon, type IconName } from '../../components/Icon';
import { useI18n } from '../../lib/i18n';
import { isMessageKey, type MessageKey } from '../../locales';
import type { StepCheck, TaskStatus, TaskStep } from './agentApi';
import styles from './agent.module.css';

type Tone = 'neutral' | 'primary' | 'warning' | 'success' | 'danger' | 'muted';

/** docs/03_UI_Spec.md status mapping: tone + icon + text, never color alone. */
const STATUS_TONE: Record<TaskStatus, { tone: Tone; icon: IconName }> = {
  queued: { tone: 'neutral', icon: 'history' },
  waiting_device: { tone: 'neutral', icon: 'history' },
  running: { tone: 'primary', icon: 'refresh' },
  needs_input: { tone: 'warning', icon: 'warning' },
  paused_budget: { tone: 'warning', icon: 'warning' },
  cancelling: { tone: 'muted', icon: 'stop' },
  completed: { tone: 'success', icon: 'success' },
  failed: { tone: 'danger', icon: 'danger' },
  cancelled: { tone: 'muted', icon: 'close' },
};

const TONE_CLASS: Record<Tone, string | undefined> = {
  neutral: styles.neutral,
  primary: styles.primary,
  warning: styles.warning,
  success: styles.success,
  danger: styles.danger,
  muted: styles.mutedBadge,
};

export function Badge({ tone, icon, children }: { tone: Tone; icon: IconName; children: React.ReactNode }) {
  return (
    <span className={`${styles.badge} ${TONE_CLASS[tone] ?? ''}`}>
      <Icon name={icon} size={16} />
      {children}
    </span>
  );
}

export function StatusBadge({ status }: { status: TaskStatus }) {
  const { t } = useI18n();
  const s = STATUS_TONE[status];
  return (
    <Badge tone={s.tone} icon={s.icon}>
      {t(`agent.status.${status}` as MessageKey)}
    </Badge>
  );
}

const STEP_TONE: Record<string, { tone: Tone; icon: IconName }> = {
  proposed: { tone: 'neutral', icon: 'history' },
  permitted: { tone: 'primary', icon: 'refresh' },
  started: { tone: 'primary', icon: 'refresh' },
  succeeded: { tone: 'success', icon: 'success' },
  failed: { tone: 'danger', icon: 'danger' },
  // An unknown outcome is a warning to check, never a red retry.
  unknown: { tone: 'warning', icon: 'warning' },
  skipped: { tone: 'muted', icon: 'close' },
};

export function StepBadge({ status }: { status: string }) {
  const { t } = useI18n();
  const s = STEP_TONE[status] ?? { tone: 'neutral' as const, icon: 'history' as const };
  const key = `agent.step.state.${status}`;
  return (
    <Badge tone={s.tone} icon={s.icon}>
      {isMessageKey(key) ? t(key) : status}
    </Badge>
  );
}

export function useToolLabel() {
  const { t } = useI18n();
  return (toolId: string) => {
    const key = `agent.tool.${toolId}`;
    return isMessageKey(key) ? t(key) : toolId;
  };
}

/** Human target of a step: workspace › relative path, or the URL. */
export function stepTarget(step: Pick<TaskStep, 'tool_id' | 'args'>): string {
  const a = step.args ?? {};
  if (typeof a.url === 'string') return a.url;
  const ws = typeof a.workspace_id === 'string' ? a.workspace_id : '';
  const p = typeof a.path === 'string' && a.path !== '' ? a.path : '.';
  return `${ws} › ${p}`;
}

export function useCheckLabel() {
  const { t, formatNumber } = useI18n();
  return (c: StepCheck) => {
    const key = `agent.check.${c.type}`;
    if (!isMessageKey(key)) return c.type;
    const value = typeof c.value === 'number' ? formatNumber(c.value) : (c.value ?? '');
    return t(key, { value });
  };
}

export function minutes(ms: number): number {
  return Math.ceil(ms / 60_000);
}
