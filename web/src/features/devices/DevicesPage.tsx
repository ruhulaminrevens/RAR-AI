import { useCallback, useEffect, useState } from 'react';
import { Link } from 'react-router';
import type { DeviceView, PairingView } from '../../../../shared/contracts/devices';
import { AGENT_LIMITS } from '../../../../shared/limits';
import {
  formatFingerprint,
  formatPairingHandle,
  normalizePairingHandle,
} from '../../../../shared/validation/devices';
import { useSession } from '../../app/session';
import { Button } from '../../components/Button';
import { ConfirmDialog } from '../../components/ConfirmDialog';
import { TextInput } from '../../components/Field';
import { Icon } from '../../components/Icon';
import { InlineAlert } from '../../components/InlineAlert';
import { Page, PageHeader, Section } from '../../components/Page';
import { Skeleton } from '../../components/Skeleton';
import { StatusToast } from '../../components/StatusToast';
import controls from '../../components/controls.module.css';
import { ApiFailure } from '../../lib/api';
import { useI18n } from '../../lib/i18n';
import { errorKey, type MessageKey } from '../../locales';
import { Badge } from '../agent/parts';
import styles from '../agent/agent.module.css';
import { confirmPairing, listDevices, lookupPairing, rejectPairing, revokeDevice } from './devicesApi';

interface Problem {
  key: MessageKey;
  requestId: string | null;
}
const problemOf = (err: unknown): Problem => ({
  key: errorKey(err instanceof ApiFailure ? err.code : 'UNKNOWN'),
  requestId: err instanceof ApiFailure ? err.requestId : null,
});
const requestIdProps = (p: Problem) => (p.requestId ? { requestId: p.requestId } : {});

type Connectivity = 'online' | 'stale' | 'offline';
function connectivityOf(lastSeen: number | null, now: number): Connectivity {
  if (lastSeen === null) return 'offline';
  const age = now - lastSeen;
  return age <= 60_000 ? 'online' : age <= 120_000 ? 'stale' : 'offline';
}

/** ConfirmPair (docs/03_UI_Spec.md PairDeviceDialog): name and check code to compare, expiry. */
function PairPanel({ onPaired }: { onPaired: () => void }) {
  const { t, formatDateTime, formatNumber } = useI18n();
  const { reportFailure } = useSession();
  const [code, setCode] = useState('');
  const [codeError, setCodeError] = useState<MessageKey | null>(null);
  const [found, setFound] = useState<{ handle: string; view: PairingView } | null>(null);
  const [problem, setProblem] = useState<Problem | null>(null);
  const [done, setDone] = useState<MessageKey | null>(null);
  const [busy, setBusy] = useState(false);

  const find = async (event: React.FormEvent) => {
    event.preventDefault();
    setProblem(null);
    setDone(null);
    setFound(null);
    const handle = normalizePairingHandle(code);
    if (!handle) {
      setCodeError('devices.pair.invalid');
      return;
    }
    setCodeError(null);
    setBusy(true);
    try {
      setFound({ handle, view: await lookupPairing(handle) });
    } catch (err) {
      if (err instanceof ApiFailure && err.code === 'NOT_FOUND')
        setProblem({ key: 'devices.pair.notFound', requestId: null });
      else {
        reportFailure(err);
        setProblem(problemOf(err));
      }
    } finally {
      setBusy(false);
    }
  };

  const decide = async (confirm: boolean) => {
    if (!found) return;
    setBusy(true);
    setProblem(null);
    try {
      if (confirm) await confirmPairing(found.handle, found.view.device_name, found.view.fingerprint);
      else await rejectPairing(found.handle);
      setDone(confirm ? 'devices.pair.confirmed' : 'devices.pair.rejected');
      setFound(null);
      setCode('');
      if (confirm) onPaired();
    } catch (err) {
      if (err instanceof ApiFailure && err.code === 'NOT_FOUND')
        setProblem({ key: 'devices.pair.notFound', requestId: null });
      else if (err instanceof ApiFailure && err.code === 'DEVICE_LIMIT')
        setProblem({ key: 'devices.pair.limit', requestId: null });
      else {
        reportFailure(err);
        setProblem(problemOf(err));
      }
    } finally {
      setBusy(false);
    }
  };

  return (
    <Section
      id="pair-heading"
      icon="plus"
      title={t('devices.pair.heading')}
      description={t('devices.pair.handleHint')}
    >
      <form className={styles.pairRow} onSubmit={(e) => void find(e)}>
        <div className={styles.grow}>
          <TextInput
            label={t('devices.pair.handle')}
            {...(codeError ? { error: t(codeError) } : {})}
            autoComplete="off"
            spellCheck={false}
            value={code}
            onChange={(e) => setCode(e.target.value)}
          />
        </div>
        <Button type="submit" variant="primary" disabled={busy || code.trim() === ''}>
          {t('devices.pair.lookup')}
        </Button>
      </form>
      {problem ? (
        <InlineAlert
          tone={problem.key === 'devices.pair.notFound' ? 'warning' : 'danger'}
          heading={
            problem.key === 'devices.pair.limit'
              ? t('devices.pair.limit', { max: formatNumber(AGENT_LIMITS.maxActiveDevicesPerUser) })
              : t(problem.key)
          }
          {...requestIdProps(problem)}
        />
      ) : null}
      {done ? (
        <InlineAlert tone={done === 'devices.pair.confirmed' ? 'success' : 'info'} heading={t(done)} />
      ) : null}
      {found ? (
        <section className={styles.approval} aria-labelledby="compare-heading">
          <h3 id="compare-heading">{t('devices.pair.compare')}</h3>
          <p>{t('devices.pair.compareBody')}</p>
          <dl className={styles.facts}>
            <dt>{t('devices.pair.name')}</dt>
            <dd>{found.view.device_name}</dd>
            <dt>{t('devices.pair.fingerprint')}</dt>
            <dd className={styles.fingerprint}>{formatFingerprint(found.view.fingerprint)}</dd>
          </dl>
          <p className={styles.muted}>
            {formatPairingHandle(found.handle)} ·{' '}
            {t('devices.pair.expires', { time: formatDateTime(found.view.expires_at) })}
          </p>
          <div className={styles.row}>
            <Button variant="primary" disabled={busy} onClick={() => void decide(true)}>
              {t('devices.pair.confirm')}
            </Button>
            <Button disabled={busy} onClick={() => void decide(false)}>
              {t('devices.pair.reject')}
            </Button>
          </div>
        </section>
      ) : null}
    </Section>
  );
}

/**
 * /devices — F10 (docs/02_AppFlow.md, docs/03_UI_Spec.md DeviceCard, PairDeviceDialog). The
 * owner confirms a pairing after comparing the computer's name and check code, sees each
 * paired computer's connectivity, offered folders and emergency stop, opens its permissions
 * and removes it. No token, pairing secret, key or path on the computer is ever shown.
 */
export function DevicesPage() {
  const { t, formatDateTime } = useI18n();
  const { reportFailure } = useSession();
  const [devices, setDevices] = useState<DeviceView[] | null>(null);
  const [loadProblem, setLoadProblem] = useState<Problem | null>(null);
  const [removing, setRemoving] = useState<DeviceView | null>(null);
  const [problem, setProblem] = useState<Problem | null>(null);
  const [toast, setToast] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const now = Date.now();

  const load = useCallback(async () => {
    try {
      setDevices((await listDevices()).items);
      setLoadProblem(null);
    } catch (err) {
      reportFailure(err);
      setLoadProblem(problemOf(err));
    }
  }, [reportFailure]);

  useEffect(() => {
    void load();
  }, [load]);

  const remove = async () => {
    if (!removing) return;
    setBusy(true);
    setProblem(null);
    try {
      await revokeDevice(removing.id, removing.revision);
      setToast(t('devices.removed', { name: removing.name }));
    } catch (err) {
      reportFailure(err);
      setProblem(problemOf(err));
    } finally {
      setRemoving(null);
      setBusy(false);
      await load();
    }
  };

  const active = devices?.filter((d) => d.status === 'active') ?? [];
  const revoked = devices?.filter((d) => d.status !== 'active') ?? [];

  return (
    <Page>
      <PageHeader title={t('devices.title')} description={t('devices.intro')} />

      <Section
        id="devices-heading"
        icon="computer"
        title={t('devices.list.heading')}
        actions={
          <Button iconOnly aria-label={t('action.refresh')} onClick={() => void load()}>
            <Icon name="refresh" />
          </Button>
        }
      >
        {loadProblem ? (
          <InlineAlert
            tone="danger"
            heading={t(loadProblem.key)}
            {...requestIdProps(loadProblem)}
            action={{ label: t('action.retry'), onClick: () => void load() }}
          />
        ) : null}
        {problem ? <InlineAlert tone="danger" heading={t(problem.key)} {...requestIdProps(problem)} /> : null}
        {devices === null ? (
          <Skeleton lines={3} />
        ) : active.length === 0 ? (
          <p className={styles.muted}>{t('devices.list.empty')}</p>
        ) : (
          <ul className={styles.rows}>
            {active.map((d) => {
              const c = connectivityOf(d.last_seen_at, now);
              return (
                <li key={d.id} className={styles.taskCard}>
                  <div className={styles.taskText}>
                    <div className={styles.row}>
                      <p className={styles.taskTitle}>{d.name}</p>
                      <Badge
                        tone={c === 'online' ? 'success' : c === 'stale' ? 'warning' : 'neutral'}
                        icon={c === 'online' ? 'success' : c === 'stale' ? 'warning' : 'close'}
                      >
                        {t(`agent.connectivity.${c}` as MessageKey)}
                      </Badge>
                    </div>
                    <p className={styles.muted}>
                      {d.workspaces.length > 0
                        ? t('devices.card.workspaces', { list: d.workspaces.map((w) => w.label).join(', ') })
                        : t('devices.card.noWorkspaces')}
                    </p>
                    <p className={styles.muted}>
                      {d.last_seen_at === null
                        ? t('devices.card.neverSeen')
                        : t('devices.card.lastSeen', { time: formatDateTime(d.last_seen_at) })}
                    </p>
                    {d.local_stop ? (
                      <InlineAlert tone="warning" heading={t('devices.card.localStop')} />
                    ) : null}
                  </div>
                  <div className={styles.actions}>
                    <Link className={controls.linkButton} to={`/devices/${d.id}/permissions`}>
                      {t('devices.card.permissions')}
                    </Link>
                    <Button
                      iconOnly
                      aria-label={t('devices.card.removeLabel', { name: d.name })}
                      disabled={busy}
                      onClick={() => setRemoving(d)}
                    >
                      <Icon name="trash" size={18} />
                    </Button>
                  </div>
                </li>
              );
            })}
          </ul>
        )}
        {revoked.length > 0 ? (
          <ul className={styles.rows}>
            {revoked.map((d) => (
              <li key={d.id} className={styles.taskCard}>
                <p className={styles.taskTitle}>{d.name}</p>
                <Badge tone="muted" icon="close">
                  {t('devices.card.revoked')}
                </Badge>
              </li>
            ))}
          </ul>
        ) : null}
      </Section>

      <PairPanel onPaired={() => void load()} />

      <ConfirmDialog
        open={removing !== null}
        heading={t('devices.remove.heading', { name: removing?.name ?? '' })}
        description={t('devices.remove.body')}
        confirmLabel={t('devices.card.remove')}
        destructive
        initialFocus="cancel"
        busy={busy}
        onCancel={() => setRemoving(null)}
        onConfirm={() => void remove()}
      />
      <StatusToast message={toast} onDone={() => setToast(null)} />
    </Page>
  );
}
