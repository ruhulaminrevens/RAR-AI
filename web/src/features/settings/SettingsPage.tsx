import { useEffect, useRef, useState } from 'react';
import { Link } from 'react-router';
import type { BackupDocument } from '../../../../shared/contracts/backup';
import type { Locale, SettingsDto, Theme } from '../../../../shared/contracts/settings';
import type { UsageDto } from '../../../../shared/contracts/usage';
import { LIMITS } from '../../../../shared/limits';
import { parseBackup, type ImportPlan } from '../../../../shared/validation/backup';
import { useSession } from '../../app/session';
import { Button } from '../../components/Button';
import { ConfirmDialog } from '../../components/ConfirmDialog';
import { Select } from '../../components/Field';
import { Icon } from '../../components/Icon';
import { InlineAlert } from '../../components/InlineAlert';
import { StatusToast } from '../../components/StatusToast';
import { ApiFailure, apiFetch, apiJson, apiSend } from '../../lib/api';
import { useI18n } from '../../lib/i18n';
import { applyTheme } from '../../lib/theme';
import { errorKey, type MessageKey } from '../../locales';
import { ProviderStatusPanel } from '../providers/ProviderStatusPanel';
import styles from './settings.module.css';

interface Problem {
  key: MessageKey;
  values?: Record<string, string | number>;
  requestId?: string | null;
}

function problemFrom(err: unknown): Problem {
  return {
    key: errorKey(err instanceof ApiFailure ? err.code : 'UNKNOWN'),
    requestId: err instanceof ApiFailure ? err.requestId : null,
  };
}

/** /settings — F05: theme/language (optimistic preview, rollback on failure), backup and logout. */
export function SettingsPage() {
  const { t, formatNumber } = useI18n();
  const session = useSession();
  const { reportFailure, setSettings, logout } = session;
  const settings = session.state.kind === 'ready' ? session.state.settings : null;
  const isOwner = session.state.kind === 'ready' && session.state.role === 'owner';
  const displayName = session.state.kind === 'ready' ? session.state.displayName : '';

  const [saving, setSaving] = useState(false);
  const [settingsProblem, setSettingsProblem] = useState<Problem | null>(null);
  const [usage, setUsage] = useState<UsageDto | null>(null);
  const [toast, setToast] = useState<string | null>(null);
  const [exporting, setExporting] = useState(false);
  const [backupProblem, setBackupProblem] = useState<Problem | null>(null);
  const [preview, setPreview] = useState<{ doc: unknown; plan: ImportPlan } | null>(null);
  const [importing, setImporting] = useState(false);
  const fileRef = useRef<HTMLInputElement>(null);

  useEffect(() => {
    apiJson<UsageDto>('/api/v1/usage').then(setUsage, (err: unknown) => reportFailure(err));
  }, [reportFailure]);

  if (!settings) return null;

  const save = async (next: { theme: Theme; locale: Locale }) => {
    const previous = settings;
    setSettingsProblem(null);
    applyTheme(document.documentElement, next.theme); // optimistic visual preview
    setSaving(true);
    try {
      const saved = await apiSend<SettingsDto>('/api/v1/settings', 'PATCH', {
        ...next,
        expected_revision: previous.revision,
      });
      setSettings(saved);
      setToast(t('settings.saved'));
    } catch (err) {
      reportFailure(err);
      applyTheme(document.documentElement, previous.theme); // rollback: keep the previous setting
      if (err instanceof ApiFailure && err.code === 'REVISION_CONFLICT') {
        apiJson<SettingsDto>('/api/v1/settings').then(setSettings, reportFailure);
        setSettingsProblem({ key: 'error.REVISION_CONFLICT' });
      } else {
        setSettingsProblem(problemFrom(err));
      }
    } finally {
      setSaving(false);
    }
  };

  const exportBackup = async () => {
    setExporting(true);
    setBackupProblem(null);
    try {
      const res = await apiFetch('/api/v1/export');
      if (!res.ok || !(res.headers.get('content-type') ?? '').includes('application/json')) {
        const body = (await res.json().catch(() => null)) as {
          error?: { code?: string; request_id?: string };
        } | null;
        throw new ApiFailure(
          (body?.error?.code ?? 'UNKNOWN') as never,
          res.status,
          body?.error?.request_id ?? null,
          false,
        );
      }
      const blob = await res.blob();
      const name =
        /filename="([^"]+)"/.exec(res.headers.get('content-disposition') ?? '')?.[1] ?? 'rar-ai-backup.json';
      const url = URL.createObjectURL(blob);
      const link = document.createElement('a');
      link.href = url;
      link.download = name;
      link.click();
      setTimeout(() => URL.revokeObjectURL(url), 1_000);
      setToast(t('backup.exported'));
    } catch (err) {
      reportFailure(err);
      setBackupProblem(problemFrom(err));
    } finally {
      setExporting(false);
    }
  };

  const chooseFile = async (file: File | undefined) => {
    setBackupProblem(null);
    if (!file) return; // picker cancelled: nothing changes
    if (file.size > LIMITS.importMaxBytes) return setBackupProblem({ key: 'backup.fileTooBig' });
    let doc: unknown;
    try {
      doc = JSON.parse(await file.text()) as unknown;
    } catch {
      return setBackupProblem({ key: 'backup.notJson' });
    }
    const parsed = parseBackup(doc, Date.now());
    if (!parsed.ok) return setBackupProblem({ key: 'backup.invalid', values: { path: parsed.path } });
    setPreview({ doc, plan: parsed.value });
  };

  const confirmImport = async () => {
    if (!preview) return;
    setImporting(true);
    try {
      const result = await apiSend<{
        imported_conversations: number;
        imported_turns: number;
        settings_applied: boolean;
      }>('/api/v1/import', 'POST', preview.doc as BackupDocument);
      setPreview(null);
      setToast(
        t('backup.imported', {
          conversations: formatNumber(result.imported_conversations),
          turns: formatNumber(result.imported_turns),
        }),
      );
      if (result.settings_applied) apiJson<SettingsDto>('/api/v1/settings').then(setSettings, reportFailure);
    } catch (err) {
      reportFailure(err);
      setPreview(null);
      setBackupProblem(problemFrom(err));
    } finally {
      setImporting(false);
      if (fileRef.current) fileRef.current.value = '';
    }
  };

  return (
    <div className={styles.settings}>
      <h1>{t('settings.title')}</h1>

      <section className={styles.card} aria-labelledby="pref-heading">
        <h2 id="pref-heading">
          <Icon name="settings" />
          {t('settings.theme')} · {t('settings.language')}
        </h2>
        <div className={styles.grid}>
          <Select
            label={t('settings.theme')}
            value={settings.theme}
            disabled={saving}
            onChange={(e) => void save({ theme: e.target.value as Theme, locale: settings.locale })}
          >
            <option value="system">{t('settings.theme.system')}</option>
            <option value="light">{t('settings.theme.light')}</option>
            <option value="dark">{t('settings.theme.dark')}</option>
          </Select>
          <Select
            label={t('settings.language')}
            value={settings.locale}
            disabled={saving}
            onChange={(e) => void save({ theme: settings.theme, locale: e.target.value as Locale })}
          >
            <option value="bn" lang="bn">
              {t('settings.language.bn')}
            </option>
            <option value="en" lang="en">
              {t('settings.language.en')}
            </option>
          </Select>
        </div>
        {saving ? <p className={styles.muted}>{t('status.saving')}</p> : null}
        {settingsProblem ? (
          <InlineAlert
            tone="danger"
            heading={t(settingsProblem.key)}
            {...(settingsProblem.requestId ? { requestId: settingsProblem.requestId } : {})}
            onDismiss={() => setSettingsProblem(null)}
          />
        ) : null}
        {usage?.share ? (
          // Members (ADR11): their own daily share across providers is what matters.
          <p className={styles.muted}>
            {t('settings.usageShare', {
              used: formatNumber(usage.share.used),
              limit: formatNumber(usage.share.limit),
            })}
          </p>
        ) : usage && (usage.providers?.length ?? 0) > 1 ? (
          usage.providers.map((p) => (
            <p key={p.provider_id} className={styles.muted}>
              {t('settings.usageProvider', {
                provider:
                  p.provider_id === 'gemini'
                    ? 'Google Gemini'
                    : p.provider_id === 'groq'
                      ? 'Groq'
                      : p.provider_id === 'cloudflare'
                        ? 'Cloudflare Workers AI'
                        : 'OpenRouter',
                attempts: formatNumber(p.attempts),
                limit: formatNumber(p.local_limit),
              })}
            </p>
          ))
        ) : usage ? (
          <p className={styles.muted}>
            {t('settings.usage', {
              attempts: formatNumber(usage.attempts),
              limit: formatNumber(usage.local_limit),
            })}
          </p>
        ) : null}
      </section>

      <ProviderStatusPanel usage={usage} showAgent={isOwner} onFailure={reportFailure} />

      <section className={styles.card} aria-labelledby="memory-card-heading">
        <h2 id="memory-card-heading">
          <Icon name="bookmark" />
          {t('memory.cardTitle')}
        </h2>
        <p className={styles.muted}>
          {t('memory.cardBody')}{' '}
          {settings.memory_enabled ? t('memory.indicatorOn') : t('memory.indicatorOff')}
        </p>
        <div className={styles.row}>
          <Link to="/settings/memory" className={styles.linkButton}>
            {t('memory.open')}
          </Link>
        </div>
      </section>

      {isOwner ? (
        <section className={styles.card} aria-labelledby="members-card-heading">
          <h2 id="members-card-heading">
            <Icon name="people" />
            {t('members.cardTitle')}
          </h2>
          <p className={styles.muted}>{t('members.cardBody')}</p>
          <div className={styles.row}>
            <Link to="/settings/members" className={styles.linkButton}>
              {t('members.open')}
            </Link>
          </div>
        </section>
      ) : null}

      {isOwner ? (
        <section className={styles.card} aria-labelledby="paid-card-heading">
          <h2 id="paid-card-heading">
            <Icon name="data" />
            {t('paid.cardTitle')}
          </h2>
          <p className={styles.muted}>{t('paid.cardBody')}</p>
          <div className={styles.row}>
            <Link to="/settings/providers" className={styles.linkButton}>
              {t('paid.open')}
            </Link>
          </div>
        </section>
      ) : null}

      <section className={styles.card} aria-labelledby="backup-heading">
        <h2 id="backup-heading">
          <Icon name="file" />
          {t('backup.title')}
        </h2>
        <InlineAlert tone="warning" heading={t('backup.warning')} />
        <div className={styles.row}>
          <Button onClick={() => void exportBackup()} loading={exporting} disabled={exporting}>
            {exporting ? t('backup.exporting') : t('backup.export')}
          </Button>
          <Button onClick={() => fileRef.current?.click()}>{t('backup.import')}</Button>
          <input
            ref={fileRef}
            type="file"
            accept="application/json,.json"
            className="visually-hidden"
            tabIndex={-1}
            aria-hidden="true"
            onChange={(e) => void chooseFile(e.target.files?.[0])}
          />
        </div>
        {backupProblem ? (
          <InlineAlert
            tone="danger"
            heading={t(backupProblem.key, backupProblem.values)}
            {...(backupProblem.requestId ? { requestId: backupProblem.requestId } : {})}
            onDismiss={() => setBackupProblem(null)}
          />
        ) : null}
      </section>

      <section className={styles.card} aria-labelledby="account-heading">
        <h2 id="account-heading">
          <Icon name="logout" />
          {t('settings.account')}
        </h2>
        <p className={styles.muted}>
          {t('account.signedInAs', {
            name: displayName || (isOwner ? 'Owner' : t('members.unnamed')),
            role: t(isOwner ? 'account.role.owner' : 'account.role.member'),
          })}
        </p>
        <p className={styles.muted}>{t('settings.logoutNote')}</p>
        <div className={styles.row}>
          <Button variant="danger" onClick={logout}>
            {t('nav.logout')}
          </Button>
        </div>
      </section>

      <ConfirmDialog
        open={preview !== null}
        heading={t('backup.previewTitle')}
        description={
          preview
            ? t('backup.previewCounts', {
                conversations: formatNumber(preview.plan.conversations.length),
                turns: formatNumber(preview.plan.turnCount),
              })
            : ''
        }
        confirmLabel={t('backup.confirmImport')}
        busy={importing}
        onCancel={() => {
          setPreview(null);
          if (fileRef.current) fileRef.current.value = '';
        }}
        onConfirm={() => void confirmImport()}
      >
        <p>{t('backup.duplicatesNote')}</p>
        {preview?.plan.settings ? <p>{t('backup.settingsIncluded')}</p> : null}
      </ConfirmDialog>
      <StatusToast message={toast} onDone={() => setToast(null)} />
    </div>
  );
}
