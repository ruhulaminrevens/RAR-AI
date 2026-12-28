import { useCallback, useEffect, useId, useRef, useState } from 'react';
import { Link } from 'react-router';
import type { BriefSourceStatus, DailyBriefResponse } from '../../../../shared/jarvis/dailyBrief';
import { useSession } from '../../app/session';
import { Button } from '../../components/Button';
import { Icon, type IconName } from '../../components/Icon';
import { InlineAlert } from '../../components/InlineAlert';
import { Note, Page, PageHeader, Section } from '../../components/Page';
import { Skeleton } from '../../components/Skeleton';
import { ApiFailure, apiJson } from '../../lib/api';
import { useI18n } from '../../lib/i18n';
import { errorKey } from '../../locales';
import { useReadAloud } from '../chat/useReadAloud';
import styles from './dailyBrief.module.css';
import { useJarvisText } from './text';

interface ProblemState {
  heading: string;
  requestId: string | null;
}

function sourceTone(status: BriefSourceStatus): { icon: IconName; cls: string } {
  switch (status) {
    case 'available':
      return { icon: 'success', cls: styles.toneSuccess ?? '' };
    case 'partial':
      return { icon: 'warning', cls: styles.toneWarning ?? '' };
    case 'not_connected':
      return { icon: 'info', cls: styles.toneMuted ?? '' };
  }
}

export function DailyBriefPage() {
  const s = useJarvisText();
  const { locale, t, formatNumber } = useI18n();
  const { reportFailure } = useSession();
  const dateId = useId();

  const [selectedDate, setSelectedDate] = useState('');
  const [brief, setBrief] = useState<DailyBriefResponse | null>(null);
  const [loading, setLoading] = useState(true);
  const [problem, setProblem] = useState<ProblemState | null>(null);
  const [copied, setCopied] = useState(false);

  const readAloud = useReadAloud(brief?.date ?? null);
  const alive = useRef(true);
  const seqRef = useRef(0);

  useEffect(() => {
    alive.current = true;
    return () => {
      alive.current = false;
    };
  }, []);

  const load = useCallback(
    async (dateOverride?: string) => {
      const seq = ++seqRef.current;
      setLoading(true);
      setProblem(null);
      const query = dateOverride ? `?date=${encodeURIComponent(dateOverride)}` : '';
      try {
        const data = await apiJson<DailyBriefResponse>(`/api/v1/admin/jarvis/daily-brief${query}`);
        if (alive.current && seq === seqRef.current) {
          setBrief(data);
          setSelectedDate(data.date);
        }
      } catch (err) {
        reportFailure(err);
        if (alive.current && seq === seqRef.current) {
          setProblem({
            heading: t(errorKey(err instanceof ApiFailure ? err.code : 'UNKNOWN')),
            requestId: err instanceof ApiFailure ? err.requestId : null,
          });
        }
      } finally {
        if (alive.current && seq === seqRef.current) {
          setLoading(false);
        }
      }
    },
    [reportFailure, t],
  );

  useEffect(() => {
    void load();
  }, [load]);

  const activeMarkdown = brief ? (locale === 'bn' ? brief.markdown_bn : brief.markdown_en) : '';

  const handleCopy = async () => {
    if (!activeMarkdown) return;
    try {
      await navigator.clipboard.writeText(activeMarkdown);
      setCopied(true);
      window.setTimeout(() => setCopied(false), 1800);
    } catch {
      setCopied(false);
    }
  };

  const handleDownload = () => {
    if (!brief || !activeMarkdown) return;
    const blob = new Blob([activeMarkdown], { type: 'text/markdown;charset=utf-8' });
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = `rar-daily-brief-${brief.date}.md`;
    a.click();
    URL.revokeObjectURL(url);
  };

  const handleToggleSpeech = () => {
    if (!brief) return;
    readAloud.toggle('daily-brief', activeMarkdown);
  };

  return (
    <Page wide>
      <PageHeader title={s.title} description={s.description} />

      <Note icon="info">{s.standingNote}</Note>

      <div className={styles.controlsBar}>
        <div className={styles.dateField}>
          <label htmlFor={dateId}>{s.dateLabel}</label>
          <input
            id={dateId}
            type="date"
            value={selectedDate}
            onChange={(e) => {
              const next = e.target.value;
              setSelectedDate(next);
              if (/^\d{4}-\d{2}-\d{2}$/.test(next)) void load(next);
            }}
          />
        </div>
        <Button
          variant="secondary"
          type="button"
          loading={loading}
          disabled={loading}
          onClick={() => void load(selectedDate || undefined)}
        >
          <Icon name="refresh" size={16} />
          <span>{loading ? s.refreshing : s.refresh}</span>
        </Button>
        {brief && (
          <>
            <Button variant="secondary" type="button" onClick={() => void handleCopy()}>
              <Icon name="copy" size={16} />
              <span>{copied ? s.copiedMd : s.copyMd}</span>
            </Button>
            <Button variant="secondary" type="button" onClick={handleDownload}>
              <Icon name="arrowDown" size={16} />
              <span>{s.downloadMd}</span>
            </Button>
            <Button variant="secondary" type="button" onClick={handleToggleSpeech}>
              <Icon name={readAloud.speaking === 'daily-brief' ? 'stop' : 'speaker'} size={16} />
              <span>{readAloud.speaking === 'daily-brief' ? s.stopReading : s.readAloud}</span>
            </Button>
          </>
        )}
      </div>

      {readAloud.unavailable === 'daily-brief' && <Note icon="warning">{s.voiceUnavailable}</Note>}

      {problem && (
        <InlineAlert
          tone="danger"
          heading={problem.heading}
          action={{ label: s.retry, onClick: () => void load(selectedDate || undefined) }}
          {...(problem.requestId ? { requestId: problem.requestId } : {})}
        />
      )}

      {loading && !brief && <Skeleton lines={6} />}

      {brief && (
        <>
          <dl className={styles.metaGrid}>
            <div className={styles.metaCard}>
              <dt className={styles.metaKey}>{s.dateLabel}</dt>
              <dd className={styles.metaVal}>
                {brief.date} ({locale === 'bn' ? brief.weekday_bn : brief.weekday_en})
              </dd>
            </div>
            <div className={styles.metaCard}>
              <dt className={styles.metaKey}>{s.metaBanglaDate}</dt>
              <dd className={styles.metaVal}>
                {locale === 'bn' ? brief.bangla_date_bn : brief.bangla_date_en}
              </dd>
            </div>
            <div className={styles.metaCard}>
              <dt className={styles.metaKey}>{s.metaTimezone}</dt>
              <dd className={styles.metaVal}>{brief.timezone}</dd>
            </div>
            <div className={styles.metaCard}>
              <dt className={styles.metaKey}>{s.metaDedupKey}</dt>
              <dd className={`${styles.metaVal} ${styles.mono}`}>{brief.dedup_key.slice(0, 16)}</dd>
            </div>
          </dl>

          <Section
            id="jarvis-waiting"
            title={s.waitingSection}
            icon="warning"
            description={s.waitingDescription}
          >
            {brief.decisions_waiting.length === 0 ? (
              <p className={styles.emptyCalm}>
                <Icon name="success" size={18} />
                <span>{s.waitingEmpty}</span>
              </p>
            ) : (
              <ul className={styles.waitingList}>
                {brief.decisions_waiting.map((item) => {
                  const toneCls = item.priority === 'critical' ? styles.toneDanger : styles.toneWarning;
                  return (
                    <li key={item.id} className={styles.waitingCard}>
                      <div className={styles.badgeRow}>
                        <span className={`${styles.badge} ${toneCls ?? ''}`}>
                          {s.priorities[item.priority]}
                        </span>
                        <span className={styles.cardTitle}>{s.waitingKinds[item.kind]}</span>
                        <span className={styles.badge}>{formatNumber(item.count)}</span>
                      </div>
                      <Link to={item.route} className={styles.link}>
                        {s.openLink}
                      </Link>
                    </li>
                  );
                })}
              </ul>
            )}
          </Section>

          <Section
            id="jarvis-routine"
            title={s.routineSection}
            icon="summary"
            description={s.routineDescription}
          >
            <dl className={styles.kpiGrid}>
              {brief.routine_completions.map((grp) => (
                <div key={grp.id} className={styles.kpiCard}>
                  <dt className={styles.metaKey}>{s.routineGroups[grp.id]}</dt>
                  <dd className={styles.kpiValue}>{formatNumber(grp.count)}</dd>
                </div>
              ))}
            </dl>
          </Section>

          <Section
            id="jarvis-sources"
            title={s.coverageSection}
            icon="data"
            description={s.coverageDescription}
          >
            <ul className={styles.sourceGrid}>
              {brief.source_coverage.map((src) => {
                const tone = sourceTone(src.status);
                return (
                  <li key={src.id} className={styles.sourceCard}>
                    <h3 className={styles.cardTitle}>{s.sourceNames[src.id]}</h3>
                    <div className={styles.badgeRow}>
                      <span className={`${styles.badge} ${tone.cls}`}>
                        <Icon name={tone.icon} size={14} />
                        <span>{s.sourceStatus[src.status]}</span>
                      </span>
                      {src.dependent_totals_withheld && (
                        <span className={`${styles.badge} ${styles.toneWarning}`}>{s.withheldBadge}</span>
                      )}
                    </div>
                  </li>
                );
              })}
            </ul>
          </Section>

          <Section
            id="jarvis-markdown"
            title={s.markdownSection}
            icon="file"
            description={s.markdownDescription}
          >
            <pre className={styles.mdPreview}>{activeMarkdown}</pre>
          </Section>
        </>
      )}
    </Page>
  );
}
