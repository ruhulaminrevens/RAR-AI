import { useCallback, useEffect, useState } from 'react';
import { Link } from 'react-router';
import type { ChildDto, ChildListDto } from '../../../../shared/contracts/children';
import { LIMITS } from '../../../../shared/limits';
import { InlineAlert } from '../../components/InlineAlert';
import { Section } from '../../components/Page';
import { Switch } from '../../components/Switch';
import { ApiFailure, apiJson, apiSend } from '../../lib/api';
import { useI18n } from '../../lib/i18n';
import { errorKey } from '../../locales';
import { useSettingsText } from './text';
import styles from './settings.module.css';

const PATH = '/api/v1/admin/children';

/** The owner's site bots that may ask RAR-AI (T152, ADR17): switch, today's count and daily limit. */
export function BotsSection({
  onToast,
  onFailure,
}: {
  onToast: (text: string) => void;
  onFailure: (err: unknown) => void;
}) {
  const { t, formatNumber } = useI18n();
  const s = useSettingsText();
  const [data, setData] = useState<ChildListDto | null>(null);
  const [problem, setProblem] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);

  const fail = useCallback(
    (err: unknown) => {
      onFailure(err);
      setProblem(t(errorKey(err instanceof ApiFailure ? err.code : 'UNKNOWN')));
    },
    [onFailure, t],
  );
  const load = useCallback(() => apiJson<ChildListDto>(PATH).then(setData), []);
  useEffect(() => {
    load().catch(fail);
  }, [load, fail]);

  const save = async (child: ChildDto, change: { enabled: boolean } | { daily_limit: number }) => {
    setBusy(true);
    setProblem(null);
    try {
      await apiSend(`${PATH}/${child.id}`, 'PATCH', { ...change, expected_revision: child.revision });
      onToast(s.botSaved);
    } catch (err) {
      fail(err);
    }
    // Also after a failure: another device may have changed it.
    await load().catch(fail);
    setBusy(false);
  };

  const saveLimit = (child: ChildDto, input: HTMLInputElement) => {
    const limit = Number(input.value);
    if (limit === child.daily_limit) return;
    if (!Number.isInteger(limit) || limit < 1 || limit > LIMITS.childDailyMax) {
      input.value = String(child.daily_limit);
      return setProblem(s.botLimitWrong.replace('{max}', formatNumber(LIMITS.childDailyMax)));
    }
    void save(child, { daily_limit: limit });
  };

  return (
    <Section id="bots-heading" icon="agent" title={s.bots} description={s.botsHint}>
      {problem ? <InlineAlert tone="danger" heading={problem} onDismiss={() => setProblem(null)} /> : null}
      {data ? (
        <>
          <ul className={styles.bots}>
            {data.children.map((child) => (
              <li key={child.id}>
                <label className={styles.grow} htmlFor={`bot-${child.id}`}>
                  <span className={styles.strong}>{child.name}</span>
                  <span className={styles.muted}>
                    {child.connected
                      ? `${child.enabled ? s.botOn : s.botOff} · ${s.botToday.replace('{used}', formatNumber(child.used_today)).replace('{limit}', formatNumber(child.daily_limit))}`
                      : s.botNotConnected}
                  </span>
                </label>
                <Switch
                  id={`bot-${child.id}`}
                  checked={child.enabled}
                  disabled={busy || (!child.connected && !child.enabled)}
                  onChange={(enabled) => void save(child, { enabled })}
                />
                {child.connected ? (
                  <div className={styles.botUse}>
                    <label className={styles.muted} htmlFor={`bot-limit-${child.id}`}>
                      {s.botLimit}
                    </label>
                    <input
                      key={child.revision}
                      id={`bot-limit-${child.id}`}
                      className={styles.botLimit}
                      type="number"
                      inputMode="numeric"
                      min={1}
                      max={LIMITS.childDailyMax}
                      defaultValue={child.daily_limit}
                      disabled={busy}
                      onBlur={(e) => saveLimit(child, e.currentTarget)}
                      onKeyDown={(e) => {
                        if (e.key === 'Enter') e.currentTarget.blur();
                      }}
                    />
                  </div>
                ) : null}
              </li>
            ))}
          </ul>
          <div className={styles.linkRow}>
            <span className={styles.muted}>
              {s.botsShared.replace('{count}', formatNumber(data.shared_notes))}
            </span>
            <Link className={styles.link} to="/settings/memory">
              {s.botsNotes}
            </Link>
          </div>
        </>
      ) : null}
    </Section>
  );
}
