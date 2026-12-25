import { useCallback, useEffect, useState } from 'react';
import type { AccountSettingsDto, MemberDto, MemberList } from '../../../../shared/contracts/admin';
import { LIMITS } from '../../../../shared/limits';
import { useSession } from '../../app/session';
import { Button } from '../../components/Button';
import { ConfirmDialog } from '../../components/ConfirmDialog';
import { Select, TextInput } from '../../components/Field';
import { InlineAlert } from '../../components/InlineAlert';
import { OverflowMenu } from '../../components/OverflowMenu';
import { Page, PageHeader, Section, SectionFooter } from '../../components/Page';
import { Skeleton } from '../../components/Skeleton';
import { StatusToast } from '../../components/StatusToast';
import controls from '../../components/controls.module.css';
import { ApiFailure, apiJson, apiSend } from '../../lib/api';
import { useI18n } from '../../lib/i18n';
import { errorKey, type MessageKey } from '../../locales';
import settingsStyles from '../settings/settings.module.css';
import styles from './members.module.css';

interface Problem {
  key: MessageKey;
  requestId: string | null;
}

const problemOf = (err: unknown): Problem => ({
  key: errorKey(err instanceof ApiFailure ? err.code : 'UNKNOWN'),
  requestId: err instanceof ApiFailure ? err.requestId : null,
});

const EMAIL_RE = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;

/** Whole number in [min, max] from a text field (Bangla or Latin digits), else null. */
function wholeNumber(text: string, min: number, max: number): number | null {
  const latin = text.trim().replace(/[০-৯]/g, (d) => String(d.charCodeAt(0) - 0x09e6));
  if (!/^\d{1,4}$/.test(latin)) return null;
  const n = Number(latin);
  return n >= min && n <= max ? n : null;
}

type Pending = { kind: 'suspend'; member: MemberDto } | { kind: 'remove'; member: MemberDto };

/**
 * /settings/members — F24 (docs/02_AppFlow.md, docs/03_UI_Spec.md Revision7).
 * Owner only: invite, set daily shares, suspend/resume, remove (optionally with
 * data), and the family pool and concurrency. Shows counts and dates only —
 * never a member's chats. Everything is enforced again on the server.
 */
export function MembersPage() {
  const { t, formatNumber, formatDateTime } = useI18n();
  const { reportFailure } = useSession();

  const [list, setList] = useState<MemberList | null>(null);
  const [account, setAccount] = useState<AccountSettingsDto | null>(null);
  const [loadProblem, setLoadProblem] = useState<Problem | null>(null);
  const [problem, setProblem] = useState<Problem | null>(null);
  const [toast, setToast] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);

  const [poolText, setPoolText] = useState('');
  const [poolError, setPoolError] = useState<MessageKey | null>(null);
  const [concurrency, setConcurrency] = useState('3');

  const [email, setEmail] = useState('');
  const [name, setName] = useState('');
  const [limitText, setLimitText] = useState('0');
  const [emailError, setEmailError] = useState<MessageKey | null>(null);
  const [limitError, setLimitError] = useState<MessageKey | null>(null);
  // One ID per invitation attempt, kept across retries so a lost response cannot create a duplicate.
  const [inviteId, setInviteId] = useState(() => crypto.randomUUID());

  const [limits, setLimits] = useState<Record<string, string>>({});
  const [pending, setPending] = useState<Pending | null>(null);
  const [menuFor, setMenuFor] = useState<string | null>(null);
  const [deleteData, setDeleteData] = useState(false);

  const adoptAccount = useCallback((a: AccountSettingsDto) => {
    setAccount(a);
    setPoolText(String(a.free_daily_pool));
    setConcurrency(String(a.max_concurrent_generations));
  }, []);

  const adoptList = useCallback((l: MemberList) => {
    setList(l);
    setLimits(Object.fromEntries(l.members.map((m) => [m.id, String(m.daily_free_limit)])));
    // T158: suggest a daily limit for the next invitation, never more than the pool still has.
    setLimitText(
      String(Math.min(LIMITS.memberDailyLimitDefault, Math.max(0, l.pool.daily_pool - l.pool.assigned))),
    );
  }, []);

  const load = useCallback(async () => {
    try {
      const [l, a] = await Promise.all([
        apiJson<MemberList>('/api/v1/admin/members'),
        apiJson<AccountSettingsDto>('/api/v1/admin/account-settings'),
      ]);
      adoptList(l);
      adoptAccount(a);
      setLoadProblem(null);
    } catch (err) {
      reportFailure(err);
      setLoadProblem(problemOf(err));
    }
  }, [adoptAccount, adoptList, reportFailure]);

  useEffect(() => {
    void load();
  }, [load]);

  /** Runs one admin write; a revision conflict reloads so the owner sees the current state. */
  const act = async (work: () => Promise<void>, done: string) => {
    setBusy(true);
    setProblem(null);
    try {
      await work();
      setToast(done);
    } catch (err) {
      reportFailure(err);
      setProblem(problemOf(err));
      if (err instanceof ApiFailure && (err.code === 'REVISION_CONFLICT' || err.code === 'NOT_FOUND')) {
        await load();
      }
    } finally {
      setBusy(false);
    }
  };

  const refreshPool = async () => {
    adoptAccount(await apiJson<AccountSettingsDto>('/api/v1/admin/account-settings'));
  };

  const savePool = () => {
    if (!account) return;
    const pool = wholeNumber(poolText, Math.max(1, account.assigned), account.pool_max);
    setPoolError(pool === null ? 'members.poolInvalid' : null);
    if (pool === null) return;
    void act(async () => {
      adoptAccount(
        await apiSend<AccountSettingsDto>('/api/v1/admin/account-settings', 'PATCH', {
          free_daily_pool: pool,
          max_concurrent_generations: Number(concurrency),
          expected_revision: account.revision,
        }),
      );
      adoptList(await apiJson<MemberList>('/api/v1/admin/members'));
    }, t('members.saved'));
  };

  const invite = () => {
    const address = email.trim();
    const limit = wholeNumber(limitText, 0, LIMITS.memberDailyLimitMax);
    const emailOk = address.length <= LIMITS.emailMaxChars && EMAIL_RE.test(address);
    setEmailError(emailOk ? null : 'members.emailInvalid');
    setLimitError(limit === null ? 'members.limitInvalid' : null);
    if (!emailOk || limit === null) return;
    void act(async () => {
      await apiSend<MemberDto>('/api/v1/admin/members', 'POST', {
        id: inviteId,
        email: address,
        display_name: name.trim(),
        daily_free_limit: limit,
      });
      setInviteId(crypto.randomUUID());
      setEmail('');
      setName('');
      adoptList(await apiJson<MemberList>('/api/v1/admin/members'));
      await refreshPool();
    }, t('members.invited'));
  };

  const patch = (member: MemberDto, body: Record<string, unknown>) =>
    act(async () => {
      await apiSend<MemberDto>(`/api/v1/admin/members/${member.id}`, 'PATCH', {
        ...body,
        expected_revision: member.revision,
      });
      adoptList(await apiJson<MemberList>('/api/v1/admin/members'));
      await refreshPool();
    }, t('members.saved'));

  const saveLimit = (member: MemberDto) => {
    const limit = wholeNumber(limits[member.id] ?? '', 0, LIMITS.memberDailyLimitMax);
    if (limit === null) {
      setProblem({ key: 'members.limitInvalid', requestId: null });
      return;
    }
    void patch(member, { daily_free_limit: limit });
  };

  const confirmPending = () => {
    if (!pending) return;
    const { member } = pending;
    if (pending.kind === 'suspend') {
      void patch(member, { status: 'suspended' }).finally(() => setPending(null));
      return;
    }
    const withData = deleteData;
    void act(
      async () => {
        await apiSend(`/api/v1/admin/members/${member.id}`, 'DELETE', {
          expected_revision: member.revision,
          delete_data: withData,
        });
        adoptList(await apiJson<MemberList>('/api/v1/admin/members'));
        await refreshPool();
      },
      withData ? t('members.removed') : t('members.removedKept'),
    ).finally(() => {
      setPending(null);
      setDeleteData(false);
    });
  };

  const label = (m: MemberDto) => m.display_name || m.email;

  if (loadProblem) {
    return (
      <Page>
        <PageHeader title={t('members.title')} />
        <InlineAlert
          tone="danger"
          heading={t(loadProblem.key)}
          {...(loadProblem.requestId ? { requestId: loadProblem.requestId } : {})}
          action={{ label: t('action.retry'), onClick: () => void load() }}
        />
      </Page>
    );
  }
  if (!list || !account) {
    return (
      <Page>
        <PageHeader title={t('members.title')} />
        <Skeleton lines={4} />
      </Page>
    );
  }

  return (
    <Page>
      <PageHeader title={t('members.title')} />
      {problem ? (
        <InlineAlert
          tone="danger"
          heading={t(problem.key)}
          {...(problem.requestId ? { requestId: problem.requestId } : {})}
          onDismiss={() => setProblem(null)}
        />
      ) : null}

      <Section
        id="list-heading"
        icon="people"
        title={t('members.listTitle', {
          count: formatNumber(list.members.length),
          max: formatNumber(list.pool.max_members),
        })}
      >
        {list.members.length === 0 ? (
          <p className={settingsStyles.muted}>{t('members.empty')}</p>
        ) : (
          <table className={styles.table} aria-labelledby="list-heading">
            <thead>
              <tr>
                <th scope="col">{t('members.col.member')}</th>
                <th scope="col">{t('members.col.status')}</th>
                <th scope="col">{t('members.col.limit')}</th>
                <th scope="col">{t('members.col.today')}</th>
                <th scope="col">{t('members.col.lastActive')}</th>
                <th scope="col">{t('members.col.actions')}</th>
              </tr>
            </thead>
            <tbody>
              {list.members.map((m) => (
                <tr key={m.id}>
                  <th scope="row" data-label={t('members.col.member')}>
                    <span className={styles.name}>{m.display_name || t('members.unnamed')}</span>
                    <span className={styles.email}>{m.email}</span>
                  </th>
                  <td data-label={t('members.col.status')}>
                    <span className={m.status === 'active' ? styles.chipActive : styles.chipSuspended}>
                      {t(`members.status.${m.status}`)}
                    </span>
                  </td>
                  <td data-label={t('members.col.limit')}>
                    <form
                      className={styles.limitForm}
                      onSubmit={(e) => {
                        e.preventDefault();
                        saveLimit(m);
                      }}
                    >
                      <input
                        className={`${controls.input} ${styles.limitInput}`}
                        inputMode="numeric"
                        aria-label={t('members.limitFor', { name: label(m) })}
                        value={limits[m.id] ?? ''}
                        disabled={busy}
                        onChange={(e) => setLimits((all) => ({ ...all, [m.id]: e.target.value }))}
                      />
                      {limits[m.id] === String(m.daily_free_limit) ? null : (
                        <Button
                          type="submit"
                          disabled={busy}
                          aria-label={`${t('members.saveLimit')}: ${label(m)}`}
                        >
                          {t('action.save')}
                        </Button>
                      )}
                    </form>
                  </td>
                  <td data-label={t('members.col.today')} className={styles.nowrap}>
                    {t('members.today', {
                      used: formatNumber(m.used_today),
                      limit: formatNumber(m.daily_free_limit),
                    })}
                  </td>
                  <td data-label={t('members.col.lastActive')}>
                    {m.last_active_at !== null
                      ? formatDateTime(m.last_active_at)
                      : m.bound
                        ? '—'
                        : t('members.notSignedIn')}
                  </td>
                  <td data-label={t('members.col.actions')}>
                    <OverflowMenu
                      id={`member-menu-${m.id}`}
                      label={t('members.actionsFor', { name: label(m) })}
                      open={menuFor === m.id}
                      onOpenChange={(open) => setMenuFor(open ? m.id : null)}
                      items={[
                        m.status === 'active'
                          ? {
                              key: 'suspend',
                              icon: 'stop',
                              label: t('members.suspend'),
                              disabled: busy,
                              onSelect: () => setPending({ kind: 'suspend', member: m }),
                            }
                          : {
                              key: 'resume',
                              icon: 'refresh',
                              label: t('members.resume'),
                              disabled: busy,
                              onSelect: () => void patch(m, { status: 'active' }),
                            },
                        {
                          key: 'remove',
                          icon: 'trash',
                          label: t('members.remove'),
                          danger: true,
                          disabled: busy,
                          onSelect: () => {
                            setDeleteData(false);
                            setPending({ kind: 'remove', member: m });
                          },
                        },
                      ]}
                    />
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        )}
      </Section>

      <Section
        id="invite-heading"
        icon="plus"
        title={t('members.inviteTitle')}
        description={t('members.accessReminder')}
        onSubmit={(e) => {
          e.preventDefault();
          invite();
        }}
      >
        <div className={styles.fields}>
          <TextInput
            label={t('members.email')}
            type="email"
            autoComplete="off"
            spellCheck={false}
            value={email}
            disabled={busy || list.members.length >= list.pool.max_members}
            {...(emailError ? { error: t(emailError) } : {})}
            onChange={(e) => setEmail(e.target.value)}
          />
          <TextInput
            label={t('members.name')}
            maxLength={LIMITS.memberNameMaxChars}
            value={name}
            disabled={busy || list.members.length >= list.pool.max_members}
            onChange={(e) => setName(e.target.value)}
          />
          <TextInput
            label={t('members.limit')}
            hint={t('members.limitHint', { max: formatNumber(account.owner_reserve) })}
            inputMode="numeric"
            value={limitText}
            disabled={busy || list.members.length >= list.pool.max_members}
            {...(limitError ? { error: t(limitError) } : {})}
            onChange={(e) => setLimitText(e.target.value)}
          />
        </div>
        <SectionFooter>
          <Button
            type="submit"
            variant="primary"
            disabled={busy || list.members.length >= list.pool.max_members}
          >
            {t('members.invite')}
          </Button>
        </SectionFooter>
      </Section>

      <Section
        id="pool-heading"
        icon="data"
        title={t('members.poolTitle')}
        description={t('members.pool', {
          pool: formatNumber(account.effective_pool),
          assigned: formatNumber(account.assigned),
          reserve: formatNumber(account.owner_reserve),
        })}
        onSubmit={(e) => {
          e.preventDefault();
          savePool();
        }}
      >
        <div className={styles.fields}>
          <TextInput
            label={t('members.poolLabel')}
            hint={t('members.poolHint', { max: formatNumber(account.pool_max) })}
            inputMode="numeric"
            value={poolText}
            disabled={busy}
            {...(poolError
              ? {
                  error: t(poolError, {
                    min: formatNumber(Math.max(1, account.assigned)),
                    max: formatNumber(account.pool_max),
                  }),
                }
              : {})}
            onChange={(e) => setPoolText(e.target.value)}
          />
          <Select
            label={t('members.concurrencyLabel')}
            hint={t('members.concurrencyHint')}
            value={concurrency}
            disabled={busy}
            onChange={(e) => setConcurrency(e.target.value)}
          >
            {['1', '2', '3'].map((n) => (
              <option key={n} value={n}>
                {formatNumber(Number(n))}
              </option>
            ))}
          </Select>
        </div>
        <SectionFooter>
          <Button type="submit" variant="primary" disabled={busy}>
            {t('members.savePool')}
          </Button>
        </SectionFooter>
      </Section>

      <ConfirmDialog
        open={pending !== null}
        heading={
          pending
            ? t(pending.kind === 'suspend' ? 'members.suspendTitle' : 'members.removeTitle', {
                name: label(pending.member),
              })
            : ''
        }
        description={
          pending ? t(pending.kind === 'suspend' ? 'members.suspendBody' : 'members.removeBody') : ''
        }
        confirmLabel={pending?.kind === 'remove' ? t('members.remove') : t('members.suspend')}
        destructive
        initialFocus="cancel"
        busy={busy}
        onCancel={() => {
          setPending(null);
          setDeleteData(false);
        }}
        onConfirm={confirmPending}
      >
        {pending?.kind === 'remove' ? (
          <label className={styles.checkRow}>
            <input type="checkbox" checked={deleteData} onChange={(e) => setDeleteData(e.target.checked)} />
            <span>{t('members.deleteData')}</span>
          </label>
        ) : null}
      </ConfirmDialog>
      <StatusToast message={toast} onDone={() => setToast(null)} />
    </Page>
  );
}
