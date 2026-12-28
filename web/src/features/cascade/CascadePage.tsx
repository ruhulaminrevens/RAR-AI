import { useId, useState } from 'react';
import {
  CASCADE_DATA_CLASSES,
  CASCADE_MAX_STAGES,
  CASCADE_MODES,
  CASCADE_ROLES,
  SYNTHETIC_CASCADE_DEMO,
  type CascadeDataClass,
  type CascadeMode,
  type CascadePlanPreview,
  type CascadeRole,
  type CascadeRung,
} from '../../../../shared/cascade/planner';
import { useSession } from '../../app/session';
import { Button } from '../../components/Button';
import { Icon, type IconName } from '../../components/Icon';
import { InlineAlert } from '../../components/InlineAlert';
import { Note, Page, PageHeader, Section } from '../../components/Page';
import { ApiFailure, apiJson } from '../../lib/api';
import { useI18n } from '../../lib/i18n';
import { errorKey } from '../../locales';
import styles from './cascade.module.css';
import { useCascadeText } from './text';

interface StepDraft {
  key: string;
  title: string;
  role: CascadeRole;
  deterministic_possible: boolean;
  requires_local_device: boolean;
  allow_manual_handoff: boolean;
  estimated_micro_usd: string;
}

interface ProblemState {
  heading: string;
  detail?: string;
  requestId: string | null;
}

function demoStepDrafts(): StepDraft[] {
  return SYNTHETIC_CASCADE_DEMO.steps.map((step, i) => ({
    key: `demo-${i}`,
    title: step.title,
    role: step.role,
    deterministic_possible: step.deterministic_possible,
    requires_local_device: step.requires_local_device === true,
    allow_manual_handoff: step.allow_manual_handoff !== false,
    estimated_micro_usd: String(step.estimated_micro_usd ?? 0),
  }));
}

function rungTone(rung: CascadeRung | 'BLOCKED'): { icon: IconName; cls: string } {
  switch (rung) {
    case 'L0':
    case 'L1':
      return { icon: 'success', cls: styles.toneSuccess ?? '' };
    case 'L2':
      return { icon: 'info', cls: styles.toneInfo ?? '' };
    case 'L3':
    case 'L4':
      return { icon: 'warning', cls: styles.toneWarning ?? '' };
    case 'BLOCKED':
      return { icon: 'danger', cls: styles.toneDanger ?? '' };
  }
}

function formatMicroUsd(micro: number): string {
  const dollars = micro / 1_000_000;
  return `$${dollars.toFixed(4)}`;
}

export function CascadePage() {
  const s = useCascadeText();
  const { t, formatNumber } = useI18n();
  const { reportFailure } = useSession();

  const goalId = useId();
  const classId = useId();
  const modeId = useId();

  const [goal, setGoal] = useState(SYNTHETIC_CASCADE_DEMO.goal);
  const [dataClass, setDataClass] = useState<CascadeDataClass>(SYNTHETIC_CASCADE_DEMO.requested_class);
  const [mode, setMode] = useState<CascadeMode>(SYNTHETIC_CASCADE_DEMO.mode);
  const [steps, setSteps] = useState<StepDraft[]>(demoStepDrafts);
  const [submitting, setSubmitting] = useState(false);
  const [problem, setProblem] = useState<ProblemState | null>(null);
  const [preview, setPreview] = useState<CascadePlanPreview | null>(null);

  const handleLoadDemo = () => {
    setGoal(SYNTHETIC_CASCADE_DEMO.goal);
    setDataClass(SYNTHETIC_CASCADE_DEMO.requested_class);
    setMode(SYNTHETIC_CASCADE_DEMO.mode);
    setSteps(demoStepDrafts());
    setProblem(null);
  };

  const handleAddStep = () => {
    if (steps.length >= CASCADE_MAX_STAGES) return;
    setSteps((prev) => [
      ...prev,
      {
        key: `step-${Date.now()}-${prev.length}`,
        title: '',
        role: 'worker',
        deterministic_possible: false,
        requires_local_device: false,
        allow_manual_handoff: true,
        estimated_micro_usd: '0',
      },
    ]);
  };

  const updateStep = <K extends keyof Omit<StepDraft, 'key'>>(key: string, field: K, value: StepDraft[K]) => {
    setSteps((prev) => prev.map((st) => (st.key === key ? { ...st, [field]: value } : st)));
  };

  const removeStep = (key: string) => {
    if (steps.length <= 1) return;
    setSteps((prev) => prev.filter((st) => st.key !== key));
  };

  const handlePreview = async () => {
    if (goal.trim().length < 3 || steps.some((st) => st.title.trim().length < 2)) {
      setProblem({ heading: s.clientErrorGoal, requestId: null });
      return;
    }

    setSubmitting(true);
    setProblem(null);
    try {
      const payload = {
        goal: goal.trim(),
        requested_class: dataClass,
        mode,
        steps: steps.map((st) => ({
          title: st.title.trim(),
          role: st.role,
          deterministic_possible: st.deterministic_possible,
          requires_local_device: st.requires_local_device,
          allow_manual_handoff: st.allow_manual_handoff,
          estimated_micro_usd: Math.max(0, Math.trunc(Number(st.estimated_micro_usd) || 0)),
        })),
      };
      const data = await apiJson<CascadePlanPreview>('/api/v1/admin/cascade-preview', {
        method: 'POST',
        body: JSON.stringify(payload),
      });
      setPreview(data);
    } catch (err) {
      reportFailure(err);
      if (err instanceof ApiFailure && err.code === 'P3_BLOCKED') {
        setProblem({
          heading: t(errorKey('P3_BLOCKED')),
          detail: s.p3BlockedDetail,
          requestId: err.requestId,
        });
      } else {
        setProblem({
          heading: t(errorKey(err instanceof ApiFailure ? err.code : 'UNKNOWN')),
          requestId: err instanceof ApiFailure ? err.requestId : null,
        });
      }
    } finally {
      setSubmitting(false);
    }
  };

  return (
    <Page wide>
      <PageHeader title={s.title} description={s.description} />

      <Note icon="info">{s.standingNote}</Note>

      <div className={styles.actionRow}>
        <Button variant="secondary" type="button" onClick={handleLoadDemo} disabled={submitting}>
          <Icon name="unfold" size={16} />
          <span>{s.loadDemo}</span>
        </Button>
        <Button
          variant="primary"
          type="button"
          loading={submitting}
          disabled={submitting}
          onClick={() => void handlePreview()}
        >
          <Icon name="success" size={16} />
          <span>{submitting ? s.previewing : s.preview}</span>
        </Button>
      </div>

      {problem && (
        <InlineAlert
          tone="danger"
          heading={problem.heading}
          action={{ label: s.retry, onClick: () => void handlePreview() }}
          {...(problem.requestId ? { requestId: problem.requestId } : {})}
        >
          {problem.detail ? <p>{problem.detail}</p> : null}
        </InlineAlert>
      )}

      <Section id="cascade-inputs" title={s.formSection} icon="agent" description={s.formDescription}>
        <div className={styles.field}>
          <label htmlFor={goalId}>{s.goalLabel}</label>
          <textarea
            id={goalId}
            value={goal}
            placeholder={s.goalPlaceholder}
            onChange={(e) => setGoal(e.target.value)}
          />
        </div>

        <div className={styles.formGrid}>
          <div className={styles.field}>
            <label htmlFor={classId}>{s.classLabel}</label>
            <select
              id={classId}
              value={dataClass}
              onChange={(e) => setDataClass(e.target.value as CascadeDataClass)}
            >
              {CASCADE_DATA_CLASSES.map((c) => (
                <option key={c} value={c}>
                  {s.dataClasses[c]}
                </option>
              ))}
            </select>
          </div>
          <div className={styles.field}>
            <label htmlFor={modeId}>{s.modeLabel}</label>
            <select id={modeId} value={mode} onChange={(e) => setMode(e.target.value as CascadeMode)}>
              {CASCADE_MODES.map((m) => (
                <option key={m} value={m}>
                  {s.modes[m]}
                </option>
              ))}
            </select>
          </div>
        </div>

        <div className={styles.stepList}>
          {steps.map((st, idx) => (
            <div key={st.key} className={styles.stepEditor}>
              <div className={styles.formGrid}>
                <div className={styles.field}>
                  <label htmlFor={`title-${st.key}`}>
                    {s.stepTitleLabel} #{idx + 1}
                  </label>
                  <input
                    id={`title-${st.key}`}
                    value={st.title}
                    onChange={(e) => updateStep(st.key, 'title', e.target.value)}
                  />
                </div>
                <div className={styles.field}>
                  <label htmlFor={`role-${st.key}`}>{s.stepRoleLabel}</label>
                  <select
                    id={`role-${st.key}`}
                    value={st.role}
                    onChange={(e) => updateStep(st.key, 'role', e.target.value as CascadeRole)}
                  >
                    {CASCADE_ROLES.map((r) => (
                      <option key={r} value={r}>
                        {s.roles[r]}
                      </option>
                    ))}
                  </select>
                </div>
                <div className={styles.field}>
                  <label htmlFor={`est-${st.key}`}>{s.stepEstLabel}</label>
                  <input
                    id={`est-${st.key}`}
                    type="number"
                    min={0}
                    max={5000000}
                    value={st.estimated_micro_usd}
                    onChange={(e) => updateStep(st.key, 'estimated_micro_usd', e.target.value)}
                  />
                </div>
              </div>
              <div className={styles.checkRow}>
                <label className={styles.checkLabel}>
                  <input
                    type="checkbox"
                    checked={st.deterministic_possible}
                    onChange={(e) => updateStep(st.key, 'deterministic_possible', e.target.checked)}
                  />
                  <span>{s.stepDetLabel}</span>
                </label>
                <label className={styles.checkLabel}>
                  <input
                    type="checkbox"
                    checked={st.requires_local_device}
                    onChange={(e) => updateStep(st.key, 'requires_local_device', e.target.checked)}
                  />
                  <span>{s.stepLocalLabel}</span>
                </label>
                <label className={styles.checkLabel}>
                  <input
                    type="checkbox"
                    checked={st.allow_manual_handoff}
                    onChange={(e) => updateStep(st.key, 'allow_manual_handoff', e.target.checked)}
                  />
                  <span>{s.stepHandoffLabel}</span>
                </label>
                {steps.length > 1 && (
                  <Button variant="secondary" type="button" onClick={() => removeStep(st.key)}>
                    {s.removeStep}
                  </Button>
                )}
              </div>
            </div>
          ))}
        </div>

        <div className={styles.actionRow}>
          <Button
            variant="secondary"
            type="button"
            disabled={steps.length >= CASCADE_MAX_STAGES || submitting}
            onClick={handleAddStep}
          >
            <Icon name="plus" size={16} />
            <span>{s.addStep}</span>
          </Button>
        </div>
      </Section>

      {preview && (
        <>
          <Section
            id="cascade-summary"
            title={s.summarySection}
            icon="summary"
            description={s.summaryDescription}
          >
            <dl className={styles.kpiGrid}>
              <div className={styles.kpiCard}>
                <dt className={styles.kpiLabel}>{s.kpiStages}</dt>
                <dd className={styles.kpiValue}>{formatNumber(preview.stage_count)}</dd>
                <dd className={styles.kpiSub}>
                  {s.kpiMaxSuffix} {formatNumber(preview.budget_ceiling.max_stages)}
                </dd>
              </div>
              <div className={styles.kpiCard}>
                <dt className={styles.kpiLabel}>{s.kpiRoles}</dt>
                <dd className={styles.kpiValue}>{formatNumber(preview.distinct_roles_count)}</dd>
                <dd className={styles.kpiSub}>
                  {s.kpiMaxSuffix} {formatNumber(preview.budget_ceiling.max_roles)}
                </dd>
              </div>
              <div className={styles.kpiCard}>
                <dt className={styles.kpiLabel}>{s.kpiWorstCost}</dt>
                <dd className={styles.kpiValue}>{formatMicroUsd(preview.worst_case_micro_usd)}</dd>
                <dd className={styles.kpiSub}>
                  {preview.requires_owner_paid_confirmation ? s.kpiConfirmYes : s.kpiConfirmNo}
                </dd>
              </div>
              <div className={styles.kpiCard}>
                <dt className={styles.kpiLabel}>{s.kpiBlocked}</dt>
                <dd className={styles.kpiValue}>{formatNumber(preview.blocked_steps_count)}</dd>
                <dd className={styles.kpiSub}>{preview.requested_class}</dd>
              </div>
            </dl>
          </Section>

          <Section
            id="cascade-budget"
            title={s.budgetSection}
            icon="success"
            description={s.budgetDescription}
          >
            <ul className={styles.boundaryList}>
              <li className={styles.boundaryItem}>
                <span className={styles.boundaryKey}>{s.budgetCalls}</span>
                <span className={styles.boundaryVal}>
                  {formatNumber(preview.budget_ceiling.max_model_calls)}
                </span>
              </li>
              <li className={styles.boundaryItem}>
                <span className={styles.boundaryKey}>{s.budgetTools}</span>
                <span className={styles.boundaryVal}>
                  {formatNumber(preview.budget_ceiling.max_tool_attempts)}
                </span>
              </li>
              <li className={styles.boundaryItem}>
                <span className={styles.boundaryKey}>{s.budgetMinutes}</span>
                <span className={styles.boundaryVal}>
                  {formatNumber(preview.budget_ceiling.max_active_minutes)}
                </span>
              </li>
              <li className={styles.boundaryItem}>
                <span className={styles.boundaryKey}>{s.budgetSeq}</span>
                <span className={styles.boundaryVal}>{s.budgetSeqVal}</span>
              </li>
              <li className={styles.boundaryItem}>
                <span className={styles.boundaryKey}>{s.budgetFallback}</span>
                <span className={styles.boundaryVal}>{s.budgetFallbackVal}</span>
              </li>
              <li className={styles.boundaryItem}>
                <span className={styles.boundaryKey}>{s.budgetAuth}</span>
                <span className={styles.boundaryVal}>{s.budgetAuthVal}</span>
              </li>
              <li className={styles.boundaryItem}>
                <span className={styles.boundaryKey}>{s.budgetHash}</span>
                <span className={`${styles.boundaryVal} ${styles.monoVal}`}>
                  {preview.input_sha256.slice(0, 16)}
                </span>
              </li>
            </ul>
          </Section>

          <Section
            id="cascade-ladder"
            title={s.ladderSection}
            icon="unfold"
            description={s.ladderDescription}
          >
            <ol className={styles.planList}>
              {preview.steps.map((st) => {
                const tone = rungTone(st.selected_rung);
                return (
                  <li key={`${st.step_index}-${st.title}`} className={styles.planCard}>
                    <div className={styles.planHead}>
                      <h3 className={styles.planTitle}>
                        {formatNumber(st.step_index)}. {st.title}
                      </h3>
                      <div className={styles.badgeRow}>
                        <span className={styles.badge}>{s.roles[st.role]}</span>
                        <span className={`${styles.badge} ${tone.cls}`}>
                          <Icon name={tone.icon} size={14} />
                          <span>
                            {s.selectedRungLabel}: {s.rungs[st.selected_rung]}
                          </span>
                        </span>
                        {st.requires_owner_confirmation && (
                          <span className={`${styles.badge} ${styles.toneWarning}`}>
                            <Icon name="warning" size={14} />
                            <span>{s.confirmBadge}</span>
                          </span>
                        )}
                      </div>
                    </div>
                    {st.estimated_micro_usd > 0 && (
                      <p className={styles.kpiSub}>
                        {s.estCostLabel}: {formatMicroUsd(st.estimated_micro_usd)}
                      </p>
                    )}
                    {st.skipped_rungs.length === 0 ? (
                      <p className={styles.kpiSub}>{s.noSkippedLabel}</p>
                    ) : (
                      <ul className={styles.ladderList} aria-label={s.skippedRungsLabel}>
                        {st.skipped_rungs.map((sk) => (
                          <li key={`${st.step_index}-${sk.rung}`} className={styles.ladderLine}>
                            <span className={styles.ladderRung}>{sk.rung}</span>
                            <span>{s.skipReasons[sk.reason_code]}</span>
                          </li>
                        ))}
                      </ul>
                    )}
                  </li>
                );
              })}
            </ol>
          </Section>
        </>
      )}
    </Page>
  );
}
