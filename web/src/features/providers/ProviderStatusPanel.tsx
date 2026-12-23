import { useEffect, useState } from 'react';
import type { ModelList } from '../../../../shared/contracts/models';
import type { UsageDto } from '../../../../shared/contracts/usage';
import { Note, Section, UsageBar } from '../../components/Page';
import { apiJson } from '../../lib/api';
import { useI18n } from '../../lib/i18n';
import type { MessageKey } from '../../locales';
import styles from '../settings/settings.module.css';

type ProviderId = 'openrouter' | 'gemini' | 'groq' | 'cloudflare';
const NAMES: Record<ProviderId, string> = {
  openrouter: 'OpenRouter',
  gemini: 'Google Gemini',
  groq: 'Groq',
  cloudflare: 'Cloudflare Workers AI',
};
type State = 'ready' | 'quota' | 'unavailable';

/**
 * ProviderStatusPanel (docs/02_AppFlow.md F05/R16, docs/03_UI_Spec.md): a read-only view of
 * which free AI providers can answer now, built only from GET /models and GET /usage.
 * It has no input of any kind: keys and activation stay operator Worker secrets and the
 * owner's separate paid-key page. Quota figures are this app's local attempt estimates, not
 * what the provider itself reports, and the panel says so.
 */
export function ProviderStatusPanel({
  usage,
  showAgent,
  onFailure,
}: {
  usage: UsageDto | null;
  showAgent: boolean;
  onFailure: (err: unknown) => void;
}) {
  const { t, formatNumber, formatDateTime } = useI18n();
  const [models, setModels] = useState<ModelList | null>(null);
  const [failed, setFailed] = useState(false);

  useEffect(() => {
    let alive = true;
    apiJson<ModelList>('/api/v1/models').then(
      (m) => alive && setModels(m),
      (err: unknown) => {
        if (!alive) return;
        setFailed(true);
        onFailure(err);
      },
    );
    return () => {
      alive = false;
    };
  }, [onFailure]);

  const ids: ProviderId[] = ['openrouter', 'gemini', 'groq', 'cloudflare'];
  const rows = ids
    .map((id) => {
      const mine = models?.models.filter((m) => m.provider_id === id) ?? [];
      const u = usage?.providers?.find((p) => p.provider_id === id) ?? null;
      const state: State =
        mine.length === 0 ? 'unavailable' : u && u.attempts >= u.local_limit ? 'quota' : 'ready';
      return {
        id,
        state,
        chat: mine.length,
        agent: mine.filter((m) => m.modes?.includes('agent')).length,
        usage: u,
      };
    })
    // Gemini and Groq appear only when the operator has configured them (models or usage).
    .filter((r) => r.id === 'openrouter' || r.chat > 0 || r.usage !== null);

  return (
    <Section
      id="provider-status-heading"
      icon="agent"
      title={t('settings.providerStatus.heading')}
      description={
        models
          ? t('settings.providerStatus.checked', { time: formatDateTime(models.checked_at) })
          : t(failed ? 'settings.providerStatus.failed' : 'settings.providerStatus.loading')
      }
    >
      {usage?.share ? (
        // Members (ADR11): their own daily share across providers is what matters.
        <div>
          <p>
            {t('settings.usageShare', {
              used: formatNumber(usage.share.used),
              limit: formatNumber(usage.share.limit),
            })}
          </p>
          <UsageBar used={usage.share.used} limit={usage.share.limit} />
        </div>
      ) : usage && !usage.providers?.length ? (
        <p className={styles.muted}>
          {t('settings.usage', {
            attempts: formatNumber(usage.attempts),
            limit: formatNumber(usage.local_limit),
          })}
        </p>
      ) : null}
      {models ? (
        <ul className={styles.providerList}>
          {rows.map((r) => (
            <li key={r.id} data-provider={r.id}>
              <div className={styles.providerTop}>
                <p className={styles.providerName}>
                  {NAMES[r.id]} ·{' '}
                  <span className={styles[r.state]}>
                    {t(`settings.providerStatus.state.${r.state}` as MessageKey)}
                  </span>
                </p>
                {r.usage ? (
                  <p className={styles.muted}>
                    {t('settings.providerStatus.today', {
                      attempts: formatNumber(r.usage.attempts),
                      limit: formatNumber(r.usage.local_limit),
                    })}
                  </p>
                ) : null}
              </div>
              {r.usage ? <UsageBar used={r.usage.attempts} limit={r.usage.local_limit} /> : null}
              <p className={styles.muted}>
                {t('settings.providerStatus.models', { count: formatNumber(r.chat) })}
                {showAgent
                  ? ` · ${t('settings.providerStatus.agentModels', { count: formatNumber(r.agent) })}`
                  : ''}
              </p>
            </li>
          ))}
        </ul>
      ) : null}
      <Note>{t('settings.providerStatus.dataNote')}</Note>
    </Section>
  );
}
