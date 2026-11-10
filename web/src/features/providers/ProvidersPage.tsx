import { useCallback, useEffect, useMemo, useState } from 'react';
import type {
  PaidBlocker,
  PaidMode,
  PaidModelDto,
  PaidModelList,
  PaidPolicyDto,
  ProviderKeyDto,
  ProviderKeyList,
} from '../../../../shared/contracts/admin';
import { useSession } from '../../app/session';
import { Button } from '../../components/Button';
import { ConfirmDialog } from '../../components/ConfirmDialog';
import { TextInput } from '../../components/Field';
import { InlineAlert } from '../../components/InlineAlert';
import { Skeleton } from '../../components/Skeleton';
import { StatusToast } from '../../components/StatusToast';
import { ApiFailure, apiJson, apiSend } from '../../lib/api';
import { useI18n } from '../../lib/i18n';
import { formatUsd, formatUsdApprox, microToUsdInput, usdToMicro } from '../../lib/money';
import { errorKey, type MessageKey } from '../../locales';
import settingsStyles from '../settings/settings.module.css';
import styles from './providers.module.css';

const MAX_MODELS = 20;
const SHOWN_MODELS = 50;
const MODES: readonly PaidMode[] = ['off', 'ask', 'auto'];

interface Problem {
  key: MessageKey;
  requestId: string | null;
}

const problemOf = (err: unknown): Problem => ({
  key: errorKey(err instanceof ApiFailure ? err.code : 'UNKNOWN'),
  requestId: err instanceof ApiFailure ? err.requestId : null,
});

/**
 * /settings/providers — F22 admin panel (R32, docs/03_UI_Spec.md Revision6):
 * OpenRouter key (write-only), paid mode, budget and daily cap, approved paid
 * models. Everything is enforced again on the server; this page only edits it.
 */
/** Families with their own cap field in the panel (owner decision 2026-11-10, T87b). */
const PANEL_FAMILIES = ['anthropic', 'openai'] as const;

export function ProvidersPage() {
  const { t, formatNumber, formatDateTime, locale } = useI18n();
  const { reportFailure } = useSession();
  const usd = (micro: number) => formatUsd(locale, micro);

  const [keys, setKeys] = useState<ProviderKeyList | null>(null);
  const [policy, setPolicy] = useState<PaidPolicyDto | null>(null);
  const [catalog, setCatalog] = useState<PaidModelDto[] | 'error' | null>(null);
  const [problem, setProblem] = useState<Problem | null>(null);
  const [toast, setToast] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);

  const [keyInput, setKeyInput] = useState('');
  const [replacing, setReplacing] = useState(false);
  const [confirm, setConfirm] = useState<'replace' | 'delete' | 'auto' | null>(null);

  const [budgetText, setBudgetText] = useState('');
  const [capText, setCapText] = useState('');
  const [budgetError, setBudgetError] = useState<MessageKey | null>(null);
  const [capError, setCapError] = useState<MessageKey | null>(null);
  /** Per-family monthly caps shown in the panel (T87b); other families keep their saved values. */
  const [familyText, setFamilyText] = useState<Record<string, string>>({ anthropic: '', openai: '' });
  const [familyError, setFamilyError] = useState<MessageKey | null>(null);

  const [search, setSearch] = useState('');
  const [selected, setSelected] = useState<string[]>([]);
  const [modelsError, setModelsError] = useState<string | null>(null);

  const adoptPolicy = useCallback((p: PaidPolicyDto) => {
    setPolicy(p);
    setBudgetText(microToUsdInput(p.monthly_budget_micro_usd));
    setCapText(String(p.daily_paid_call_cap));
    setFamilyText(
      Object.fromEntries(PANEL_FAMILIES.map((f) => [f, microToUsdInput(p.provider_caps[f] ?? 0)])),
    );
    setSelected(p.approved_models.map((m) => m.model_id));
  }, []);

  const load = useCallback(async () => {
    try {
      const [k, p] = await Promise.all([
        apiJson<ProviderKeyList>('/api/v1/admin/provider-keys'),
        apiJson<PaidPolicyDto>('/api/v1/admin/paid-policy'),
      ]);
      setKeys(k);
      adoptPolicy(p);
    } catch (err) {
      reportFailure(err);
      setProblem(problemOf(err));
    }
    try {
      setCatalog((await apiJson<PaidModelList>('/api/v1/admin/paid-models')).models);
    } catch (err) {
      reportFailure(err);
      setCatalog('error');
    }
  }, [adoptPolicy, reportFailure]);

  useEffect(() => {
    void load();
  }, [load]);

  /** One write; a revision conflict reloads so the owner sees the current state. */
  const run = async (work: () => Promise<void>, success: string) => {
    setBusy(true);
    setProblem(null);
    try {
      await work();
      setToast(success);
    } catch (err) {
      reportFailure(err);
      setProblem(problemOf(err));
      if (err instanceof ApiFailure && err.code === 'REVISION_CONFLICT') void load();
    } finally {
      setBusy(false);
    }
  };

  const patchPolicy = (fields: Record<string, unknown>, success = t('paid.saved')) => {
    if (!policy) return Promise.resolve();
    return run(async () => {
      adoptPolicy(
        await apiSend<PaidPolicyDto>('/api/v1/admin/paid-policy', 'PATCH', {
          ...fields,
          expected_revision: policy.revision,
        }),
      );
    }, success);
  };

  const key: ProviderKeyDto | null = keys?.keys.find((k) => k.provider_id === 'openrouter') ?? null;

  const saveKey = () =>
    run(async () => {
      const saved = await apiSend<ProviderKeyDto>('/api/v1/admin/provider-keys/openrouter', 'PUT', {
        key: keyInput,
        expected_revision: key?.revision ?? 0,
      });
      setKeys((k) => (k ? { ...k, keys: [saved] } : k));
      setKeyInput('');
      setReplacing(false);
      // Readiness depends on the key.
      adoptPolicy(await apiJson<PaidPolicyDto>('/api/v1/admin/paid-policy'));
    }, t('paid.keySavedToast'));

  const refreshKey = () =>
    run(async () => {
      const fresh = await apiSend<ProviderKeyDto>(
        '/api/v1/admin/provider-keys/openrouter/refresh',
        'POST',
        {},
      );
      setKeys((k) => (k ? { ...k, keys: [fresh] } : k));
    }, t('paid.keyRefreshed'));

  /** OpenRouter reports daily/weekly/monthly or null (a total limit). */
  const resetLabel = (reset: string | null): string =>
    reset === null
      ? t('paid.reset.none')
      : reset === 'daily' || reset === 'weekly' || reset === 'monthly'
        ? t(`paid.reset.${reset}`)
        : t('paid.reset.other', { period: reset });

  const deleteKey = () =>
    run(async () => {
      if (!key) return;
      await apiSend('/api/v1/admin/provider-keys/openrouter', 'DELETE', { expected_revision: key.revision });
      setKeys((k) => (k ? { ...k, keys: [] } : k));
      adoptPolicy(await apiJson<PaidPolicyDto>('/api/v1/admin/paid-policy'));
    }, t('paid.keyDeletedToast'));

  const saveBudget = () => {
    const budget = usdToMicro(budgetText);
    const capNumber = Number(capText.trim());
    const capOk = /^\d{1,3}$/.test(capText.trim()) && capNumber <= 500;
    const budgetOk = budget !== null && budget <= 10_000_000_000;
    const familyCaps = Object.fromEntries(PANEL_FAMILIES.map((f) => [f, usdToMicro(familyText[f] ?? '')]));
    const familyOk = Object.values(familyCaps).every((v) => v !== null && v <= 10_000_000_000);
    setBudgetError(budgetOk ? null : 'paid.budgetInvalid');
    setCapError(capOk ? null : 'paid.capInvalid');
    setFamilyError(familyOk ? null : 'paid.familyCapInvalid');
    if (!budgetOk || !capOk || !familyOk || !policy) return;
    void patchPolicy({
      monthly_budget_micro_usd: budget,
      daily_paid_call_cap: capNumber,
      provider_caps: { ...policy.provider_caps, ...(familyCaps as Record<string, number>) },
    });
  };

  const approvedById = useMemo(
    () => new Map((policy?.approved_models ?? []).map((m) => [m.model_id, m])),
    [policy],
  );
  const catalogById = useMemo(
    () => new Map((Array.isArray(catalog) ? catalog : []).map((m) => [m.model_id, m])),
    [catalog],
  );
  const needle = search.trim().toLowerCase();
  const matches = Array.isArray(catalog)
    ? catalog.filter(
        (m) =>
          !selected.includes(m.model_id) &&
          (needle === '' ||
            m.model_id.toLowerCase().includes(needle) ||
            m.label.toLowerCase().includes(needle)),
      )
    : [];
  const shown = matches.slice(0, SHOWN_MODELS);
  const modelsChanged =
    policy !== null && selected.join('\n') !== policy.approved_models.map((m) => m.model_id).join('\n');

  const toggleModel = (id: string, on: boolean) => {
    setModelsError(null);
    if (on && selected.length >= MAX_MODELS) {
      setModelsError(t('paid.modelsTooMany', { max: formatNumber(MAX_MODELS) }));
      return;
    }
    setSelected((list) => (on ? [...list, id] : list.filter((x) => x !== id)));
  };

  if (!keys || !policy) {
    return (
      <div className={settingsStyles.settings}>
        <h1>{t('paid.title')}</h1>
        {problem ? (
          <InlineAlert
            tone="danger"
            heading={t(problem.key)}
            {...(problem.requestId ? { requestId: problem.requestId } : {})}
            action={{ label: t('action.retry'), onClick: () => void load() }}
          />
        ) : (
          <Skeleton lines={6} />
        )}
      </div>
    );
  }

  const modelRow = (id: string, checked: boolean) => {
    const current = catalogById.get(id);
    const approved = approvedById.get(id);
    const rose =
      approved !== undefined &&
      current !== undefined &&
      (current.prompt_price > approved.prompt_price || current.completion_price > approved.completion_price);
    return (
      <li key={id} className={styles.modelRow}>
        <label className={styles.checkRow}>
          <input
            type="checkbox"
            checked={checked}
            disabled={busy}
            onChange={(e) => toggleModel(id, e.target.checked)}
          />
          <span className={styles.modelText}>
            <span className={styles.modelName}>{current?.label ?? id}</span>
            <span className={styles.modelId}>{id}</span>
            {current ? (
              <span className={styles.muted}>
                {t('paid.modelPrice', {
                  input: usd(current.prompt_price),
                  output: usd(current.completion_price),
                })}
              </span>
            ) : null}
            {approved ? (
              <span className={styles.muted}>
                {t('paid.modelApprovedPrice', {
                  input: usd(approved.prompt_price),
                  output: usd(approved.completion_price),
                })}
              </span>
            ) : null}
            {rose ? <span className={styles.warning}>{t('paid.modelPriceRose')}</span> : null}
          </span>
        </label>
      </li>
    );
  };

  return (
    <div className={settingsStyles.settings}>
      <h1>{t('paid.title')}</h1>
      <p className={settingsStyles.muted}>{t('paid.intro')}</p>
      <p className={settingsStyles.muted}>{t('paid.estimateNote')}</p>
      {!keys.vault_ready ? <InlineAlert tone="warning" heading={t('paid.vaultMissing')} /> : null}
      {problem ? (
        <InlineAlert
          tone="danger"
          heading={t(problem.key)}
          {...(problem.requestId ? { requestId: problem.requestId } : {})}
          onDismiss={() => setProblem(null)}
        />
      ) : null}

      <section className={settingsStyles.card} aria-labelledby="paid-ready-heading">
        <h2 id="paid-ready-heading" className="visually-hidden">
          {t('paid.title')}
        </h2>
        {policy.ready ? (
          <p className={styles.ready}>{t('paid.ready')}</p>
        ) : (
          <p className={settingsStyles.muted}>
            {t('paid.notReady')}{' '}
            {policy.blockers.map((b: PaidBlocker) => t(`paid.blocker.${b}` as MessageKey)).join(', ')}
          </p>
        )}
      </section>

      <section className={settingsStyles.card} aria-labelledby="paid-key-heading">
        <h2 id="paid-key-heading">{t('paid.keyTitle')}</h2>
        <p className={styles.chip}>{key ? t('paid.keySaved', { last4: key.last4 }) : t('paid.keyNone')}</p>
        {key && key.limit_usd !== null ? (
          <p className={settingsStyles.muted}>
            {key.limit_remaining_usd !== null
              ? t('paid.keyLimit', {
                  limit: usd(Math.round(key.limit_usd * 1_000_000)),
                  left: usd(Math.round(key.limit_remaining_usd * 1_000_000)),
                })
              : t('paid.keyLimitUnlimitedLeft', { limit: usd(Math.round(key.limit_usd * 1_000_000)) })}{' '}
            · {resetLabel(key.limit_reset)}
          </p>
        ) : null}
        {key && key.limit_usd !== null && key.limit_reset === 'daily' ? (
          <InlineAlert tone="warning" heading={t('paid.keyDailyReset')} />
        ) : null}
        {key ? (
          <p className={settingsStyles.muted}>
            {t('paid.keyChecked', { time: formatDateTime(key.checked_at) })}
          </p>
        ) : null}
        {key && key.limit_usd === null ? <InlineAlert tone="warning" heading={t('paid.keyNoLimit')} /> : null}
        {key ? <p className={settingsStyles.muted}>{t('paid.keyNegativeNote')}</p> : null}
        {!key || replacing ? (
          <form
            className={styles.keyForm}
            onSubmit={(e) => {
              e.preventDefault();
              if (keyInput.trim() === '') return;
              if (key) setConfirm('replace');
              else void saveKey();
            }}
          >
            <TextInput
              label={t('paid.keyLabel')}
              hint={t('paid.keyHint')}
              type="password"
              autoComplete="off"
              spellCheck={false}
              value={keyInput}
              disabled={busy || !keys.vault_ready}
              onChange={(e) => setKeyInput(e.target.value)}
            />
            <div className={settingsStyles.row}>
              <Button
                type="submit"
                variant="primary"
                disabled={busy || !keys.vault_ready || keyInput.trim() === ''}
              >
                {t('paid.saveKey')}
              </Button>
              {replacing ? (
                <Button
                  onClick={() => {
                    setReplacing(false);
                    setKeyInput('');
                  }}
                >
                  {t('action.cancel')}
                </Button>
              ) : null}
            </div>
          </form>
        ) : (
          <div className={settingsStyles.row}>
            <Button disabled={busy || !keys.vault_ready} onClick={() => void refreshKey()}>
              {t('paid.refreshKey')}
            </Button>
            <Button disabled={busy || !keys.vault_ready} onClick={() => setReplacing(true)}>
              {t('paid.replaceKey')}
            </Button>
            <Button variant="danger" disabled={busy} onClick={() => setConfirm('delete')}>
              {t('paid.deleteKey')}
            </Button>
          </div>
        )}
      </section>

      <section className={settingsStyles.card} aria-labelledby="paid-mode-heading">
        <fieldset className={styles.fieldset} disabled={busy}>
          <legend id="paid-mode-heading" className={styles.legend}>
            {t('paid.modeTitle')}
          </legend>
          {MODES.map((mode) => (
            <label key={mode} className={styles.radioRow}>
              <input
                type="radio"
                name="paid-mode"
                value={mode}
                checked={policy.mode === mode}
                aria-describedby={`paid-mode-${mode}-hint`}
                onChange={() => {
                  if (mode === 'auto') setConfirm('auto');
                  else void patchPolicy({ mode });
                }}
              />
              <span className={styles.modelText}>
                <span className={styles.modelName}>{t(`paid.mode.${mode}`)}</span>
                <span id={`paid-mode-${mode}-hint`} className={styles.muted}>
                  {t(`paid.mode.${mode}Hint`)}
                </span>
              </span>
            </label>
          ))}
        </fieldset>
      </section>

      <section className={settingsStyles.card} aria-labelledby="paid-budget-heading">
        <h2 id="paid-budget-heading">{t('paid.budgetTitle')}</h2>
        <form
          onSubmit={(e) => {
            e.preventDefault();
            saveBudget();
          }}
          className={styles.keyForm}
        >
          <div className={settingsStyles.grid}>
            <TextInput
              label={t('paid.budgetLabel')}
              hint={t('paid.budgetHint')}
              inputMode="decimal"
              value={budgetText}
              disabled={busy}
              {...(budgetError ? { error: t(budgetError) } : {})}
              onChange={(e) => setBudgetText(e.target.value)}
            />
            <TextInput
              label={t('paid.capLabel')}
              hint={t('paid.capHint')}
              inputMode="numeric"
              value={capText}
              disabled={busy}
              {...(capError ? { error: t(capError) } : {})}
              onChange={(e) => setCapText(e.target.value)}
            />
            {PANEL_FAMILIES.map((family) => (
              <TextInput
                key={family}
                label={t(family === 'anthropic' ? 'paid.familyCapAnthropic' : 'paid.familyCapOpenai')}
                hint={t('paid.familyCapHint')}
                inputMode="decimal"
                value={familyText[family] ?? ''}
                disabled={busy}
                {...(familyError ? { error: t(familyError) } : {})}
                onChange={(e) => setFamilyText((prev) => ({ ...prev, [family]: e.target.value }))}
              />
            ))}
          </div>
          <div className={settingsStyles.row}>
            <Button type="submit" variant="primary" disabled={busy}>
              {t('paid.saveBudget')}
            </Button>
          </div>
        </form>
        <p className={settingsStyles.muted}>
          {t('paid.usageMonth', {
            recorded: formatUsdApprox(locale, policy.usage.month_recorded_micro_usd),
            committed: usd(policy.usage.month_committed_micro_usd),
            calls: formatNumber(policy.usage.month_calls),
          })}
        </p>
        <p className={settingsStyles.muted}>
          {t('paid.usageToday', {
            calls: formatNumber(policy.usage.day_calls),
            cap: formatNumber(policy.daily_paid_call_cap),
          })}
        </p>
        {PANEL_FAMILIES.map((family) => (
          <p key={family} className={settingsStyles.muted}>
            {t('paid.usageFamily', {
              family: t(family === 'anthropic' ? 'paid.familyAnthropic' : 'paid.familyOpenai'),
              committed: usd(
                policy.usage.families.find((f) => f.family === family)?.committed_micro_usd ?? 0,
              ),
              cap: usd(policy.provider_caps[family] ?? 0),
            })}
          </p>
        ))}
      </section>

      <section className={settingsStyles.card} aria-labelledby="paid-models-heading">
        <h2 id="paid-models-heading">{t('paid.modelsTitle')}</h2>
        <p className={settingsStyles.muted}>{t('paid.modelsHint')}</p>
        {selected.length > 0 ? (
          <ul className={styles.modelList} aria-labelledby="paid-models-heading">
            {selected.map((id) => modelRow(id, true))}
          </ul>
        ) : null}
        {catalog === null ? (
          <Skeleton lines={3} />
        ) : catalog === 'error' ? (
          <InlineAlert tone="warning" heading={t('paid.modelsUnavailable')} />
        ) : (
          <>
            <TextInput
              label={t('paid.modelSearch')}
              type="search"
              value={search}
              onChange={(e) => setSearch(e.target.value)}
            />
            {shown.length === 0 ? <p className={settingsStyles.muted}>{t('paid.modelsNone')}</p> : null}
            {shown.length > 0 ? (
              <ul className={styles.modelList} aria-label={t('paid.modelSearch')}>
                {shown.map((m) => modelRow(m.model_id, false))}
              </ul>
            ) : null}
            {matches.length > shown.length ? (
              <p className={settingsStyles.muted}>
                {t('paid.modelsMore', {
                  shown: formatNumber(shown.length),
                  total: formatNumber(matches.length),
                })}
              </p>
            ) : null}
          </>
        )}
        {modelsError ? (
          <p className={styles.warning} role="alert">
            {modelsError}
          </p>
        ) : null}
        <div className={settingsStyles.row}>
          <Button
            variant="primary"
            disabled={busy || !modelsChanged}
            onClick={() => void patchPolicy({ approved_models: selected })}
          >
            {t('paid.saveModels')}
          </Button>
        </div>
      </section>

      <ConfirmDialog
        open={confirm === 'replace'}
        heading={t('paid.replaceHeading')}
        description={t('paid.replaceBody')}
        confirmLabel={t('paid.saveKey')}
        busy={busy}
        initialFocus="cancel"
        onCancel={() => setConfirm(null)}
        onConfirm={() => {
          setConfirm(null);
          void saveKey();
        }}
      />
      <ConfirmDialog
        open={confirm === 'delete'}
        heading={t('paid.deleteHeading')}
        description={t('paid.deleteBody')}
        confirmLabel={t('paid.deleteKey')}
        destructive
        busy={busy}
        onCancel={() => setConfirm(null)}
        onConfirm={() => {
          setConfirm(null);
          void deleteKey();
        }}
      />
      <ConfirmDialog
        open={confirm === 'auto'}
        heading={t('paid.autoHeading')}
        description={t('paid.autoBody')}
        confirmLabel={t('paid.autoConfirm')}
        busy={busy}
        initialFocus="cancel"
        onCancel={() => setConfirm(null)}
        onConfirm={() => {
          setConfirm(null);
          void patchPolicy({ mode: 'auto' });
        }}
      />
      {toast ? <StatusToast message={toast} onDone={() => setToast(null)} /> : null}
    </div>
  );
}
