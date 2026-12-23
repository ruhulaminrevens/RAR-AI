import { useCallback, useEffect, useState } from 'react';
import { useParams } from 'react-router';
import {
  DATA_CATEGORIES,
  parsePolicyRules,
  PROVIDER_IDS,
  type DataCategory,
  type PolicyRules,
  type ProviderId,
} from '../../../../shared/agent/policy';
import { useSession } from '../../app/session';
import { Button } from '../../components/Button';
import { TextArea } from '../../components/Field';
import { Icon } from '../../components/Icon';
import { InlineAlert } from '../../components/InlineAlert';
import { BackLink, Note, Page, PageHeader, Section, SectionFooter } from '../../components/Page';
import { Skeleton } from '../../components/Skeleton';
import { StatusToast } from '../../components/StatusToast';
import { ApiFailure } from '../../lib/api';
import { useI18n } from '../../lib/i18n';
import { errorKey, type MessageKey } from '../../locales';
import { useToolLabel } from '../agent/parts';
import styles from '../agent/agent.module.css';
import { acceptManifest, getPolicy, listDevices, savePolicy, type PolicyBundle } from './devicesApi';

interface Draft {
  workspaces: Record<string, { read: string; write: string }>;
  web: string;
  data: DataCategory[];
  providers: ProviderId[];
}

const PROVIDER_LABEL: Record<ProviderId, string> = {
  openrouter: 'OpenRouter',
  gemini: 'Gemini',
  groq: 'Groq',
};

const toLines = (list: string[]) => list.map((p) => (p === '' ? '.' : p)).join('\n');
const fromLines = (text: string) =>
  text
    .split('\n')
    .map((l) => l.trim())
    .filter((l) => l !== '')
    .map((l) => (l === '.' ? '' : l));

function draftOf(bundle: PolicyBundle): Draft {
  const rules = bundle.rules;
  const workspaces: Draft['workspaces'] = {};
  for (const w of bundle.manifest?.workspaces ?? []) {
    const r = rules?.workspaces.find((x) => x.id === w.id);
    workspaces[w.id] = { read: toLines(r?.read ?? []), write: toLines(r?.write_new ?? []) };
  }
  return {
    workspaces,
    web: (rules?.web_origins ?? []).join('\n'),
    data: rules?.data_categories ?? [],
    providers: rules?.providers ?? [],
  };
}

/** Builds policy v1 from the form, with the shared validator naming every bad line. */
function rulesOf(bundle: PolicyBundle, draft: Draft): { rules: PolicyRules } | { bad: string[] } {
  const workspaces = (bundle.manifest?.workspaces ?? [])
    .map((w) => ({
      id: w.id,
      read: fromLines(draft.workspaces[w.id]?.read ?? ''),
      write_new: fromLines(draft.workspaces[w.id]?.write ?? ''),
    }))
    .filter((w) => w.read.length > 0 || w.write_new.length > 0);
  const candidate = {
    schema_version: 1,
    workspaces,
    web_origins: fromLines(draft.web).map((o) => o.replace(/\/+$/, '')),
    recipes: [],
    providers: draft.providers,
    data_categories: draft.data,
  };
  const parsed = parsePolicyRules(candidate);
  if (parsed.ok) return { rules: parsed.value };
  // Find the lines the validator refuses, one at a time.
  const bad: string[] = [];
  for (const w of workspaces)
    for (const p of [...w.read, ...w.write_new]) {
      const one = parsePolicyRules({
        ...candidate,
        web_origins: [],
        workspaces: [{ id: w.id, read: [p], write_new: [] }],
      });
      if (!one.ok) bad.push(p === '' ? '.' : p);
    }
  for (const o of candidate.web_origins)
    if (!parsePolicyRules({ ...candidate, workspaces: [], web_origins: [o] }).ok) bad.push(o);
  return { bad: bad.length > 0 ? bad : ['—'] };
}

/**
 * /devices/:id/permissions — F11 (docs/02_AppFlow.md, docs/03_UI_Spec.md WorkspaceGrant,
 * DomainGrant, RecipeList). Shows the computer's own offer (its local ceiling) next to the
 * server grant; the editor only offers what the computer offers and the server refuses
 * anything beyond it. Saving uses the revision it loaded; a changed offer from the computer
 * waits for acceptance, which can only narrow. Refresh keeps focus where it is.
 */
export function PermissionsPage() {
  const { t, formatDateTime, formatNumber } = useI18n();
  const { id = '' } = useParams();
  const { reportFailure } = useSession();
  const toolLabel = useToolLabel();
  const [bundle, setBundle] = useState<PolicyBundle | null>(null);
  const [name, setName] = useState('');
  const [draft, setDraft] = useState<Draft | null>(null);
  const [problem, setProblem] = useState<{ text: string; tone: 'danger' | 'warning' } | null>(null);
  const [loadProblem, setLoadProblem] = useState<MessageKey | null>(null);
  const [busy, setBusy] = useState(false);
  const [toast, setToast] = useState<string | null>(null);

  const load = useCallback(
    async (resetDraft: boolean) => {
      try {
        const [b, d] = await Promise.all([getPolicy(id), listDevices()]);
        setBundle(b);
        setName(d.items.find((x) => x.id === id)?.name ?? '');
        if (resetDraft) setDraft(draftOf(b));
        setLoadProblem(null);
      } catch (err) {
        reportFailure(err);
        setLoadProblem(errorKey(err instanceof ApiFailure ? err.code : 'UNKNOWN'));
      }
    },
    [id, reportFailure],
  );

  useEffect(() => {
    void load(true);
  }, [load]);

  if (loadProblem && !bundle)
    return (
      <Page>
        <BackLink to="/devices" label={t('perm.back')} />
        <InlineAlert
          tone="danger"
          heading={t(loadProblem)}
          action={{ label: t('action.retry'), onClick: () => void load(true) }}
        />
      </Page>
    );
  if (!bundle || !draft)
    return (
      <Page>
        <Skeleton lines={5} />
      </Page>
    );

  const tools = new Set(bundle.manifest?.tools ?? []);
  const canRead = tools.has('files.list') || tools.has('files.read_text');
  const canWrite = tools.has('files.write_new');
  const canWeb = tools.has('web.read_public');
  const offered = bundle.manifest?.workspaces ?? [];

  const save = async (event: React.FormEvent) => {
    event.preventDefault();
    setProblem(null);
    const built = rulesOf(bundle, draft);
    if ('bad' in built) {
      setProblem({ text: t('perm.invalid', { lines: built.bad.join(', ') }), tone: 'danger' });
      return;
    }
    setBusy(true);
    try {
      await savePolicy(bundle.device_id, bundle.revision, built.rules);
      setToast(t('perm.saved'));
      await load(true);
    } catch (err) {
      if (err instanceof ApiFailure && err.code === 'REVISION_CONFLICT') {
        setProblem({ text: t('perm.conflict'), tone: 'warning' });
        await load(true);
      } else if (err instanceof ApiFailure && err.code === 'VALIDATION') {
        setProblem({ text: t('perm.ceilingRefused'), tone: 'danger' });
      } else {
        reportFailure(err);
        setProblem({ text: t(errorKey(err instanceof ApiFailure ? err.code : 'UNKNOWN')), tone: 'danger' });
      }
    } finally {
      setBusy(false);
    }
  };

  const accept = async () => {
    if (!bundle.pending_manifest) return;
    setBusy(true);
    setProblem(null);
    try {
      await acceptManifest(bundle.device_id, bundle.device_revision, bundle.pending_manifest.manifest_hash);
      await load(true);
    } catch (err) {
      reportFailure(err);
      setProblem({ text: t(errorKey(err instanceof ApiFailure ? err.code : 'UNKNOWN')), tone: 'danger' });
      await load(false);
    } finally {
      setBusy(false);
    }
  };

  const toggle = <T extends string>(list: T[], value: T, on: boolean): T[] =>
    on ? [...list.filter((x) => x !== value), value] : list.filter((x) => x !== value);

  return (
    <Page>
      <PageHeader back={{ to: '/devices', label: t('perm.back') }} title={t('perm.title', { name })} />

      <Section
        id="ceiling-heading"
        icon="computer"
        title={t('perm.ceiling.heading')}
        description={t('perm.ceiling.body')}
        actions={
          <Button iconOnly aria-label={t('action.refresh')} disabled={busy} onClick={() => void load(false)}>
            <Icon name="refresh" />
          </Button>
        }
      >
        {offered.length === 0 && tools.size === 0 ? (
          <p>{t('perm.ceiling.none')}</p>
        ) : (
          <div>
            <p>{t('devices.card.workspaces', { list: offered.map((w) => w.label).join(', ') || '—' })}</p>
            <p>{t('perm.ceiling.tools', { list: [...tools].map(toolLabel).join(', ') || '—' })}</p>
          </div>
        )}
        {bundle.pending_manifest ? (
          <InlineAlert
            tone="warning"
            heading={t('perm.pending.heading')}
            action={{ label: t('perm.pending.accept'), onClick: () => void accept() }}
          >
            <p>
              {t('perm.pending.body', {
                folders: bundle.pending_manifest.workspaces.map((w) => w.label).join(', ') || '—',
                tools: bundle.pending_manifest.tools.map(toolLabel).join(', ') || '—',
              })}
            </p>
          </InlineAlert>
        ) : null}
      </Section>

      <Section
        id="grant-heading"
        icon="settings"
        title={t('perm.grant.heading')}
        description={t('perm.grant.body')}
        onSubmit={(e) => void save(e)}
      >
        {offered.length > 0 && (canRead || canWrite) ? <Note>{t('perm.workspace.hint')}</Note> : null}
        {offered.map((w) => (
          <fieldset key={w.id} className={styles.fieldset}>
            <legend>{w.label}</legend>
            <div className={styles.grid}>
              {canRead ? (
                <TextArea
                  label={t('perm.workspace.read', { name: w.label })}
                  rows={2}
                  value={draft.workspaces[w.id]?.read ?? ''}
                  onChange={(e) =>
                    setDraft({
                      ...draft,
                      workspaces: {
                        ...draft.workspaces,
                        [w.id]: { read: e.target.value, write: draft.workspaces[w.id]?.write ?? '' },
                      },
                    })
                  }
                />
              ) : (
                <p className={styles.muted}>{t('perm.workspace.notOffered')}</p>
              )}
              {canWrite ? (
                <TextArea
                  label={t('perm.workspace.write', { name: w.label })}
                  rows={2}
                  value={draft.workspaces[w.id]?.write ?? ''}
                  onChange={(e) =>
                    setDraft({
                      ...draft,
                      workspaces: {
                        ...draft.workspaces,
                        [w.id]: { read: draft.workspaces[w.id]?.read ?? '', write: e.target.value },
                      },
                    })
                  }
                />
              ) : null}
            </div>
          </fieldset>
        ))}
        {canWeb ? (
          <TextArea
            label={t('perm.web.label')}
            hint={t('perm.web.hint')}
            rows={2}
            value={draft.web}
            onChange={(e) => setDraft({ ...draft, web: e.target.value })}
          />
        ) : null}
        <fieldset className={styles.fieldset}>
          <legend>{t('perm.data.heading')}</legend>
          <div className={styles.checks}>
            {DATA_CATEGORIES.map((c) => (
              <label key={c} className={styles.checkbox}>
                <input
                  type="checkbox"
                  checked={draft.data.includes(c)}
                  onChange={(e) => setDraft({ ...draft, data: toggle(draft.data, c, e.target.checked) })}
                />
                <span>{t(`perm.data.${c}` as MessageKey)}</span>
              </label>
            ))}
          </div>
        </fieldset>
        <fieldset className={styles.fieldset}>
          <legend>{t('perm.providers.heading')}</legend>
          <div className={styles.checks}>
            {PROVIDER_IDS.map((p) => (
              <label key={p} className={styles.checkbox}>
                <input
                  type="checkbox"
                  checked={draft.providers.includes(p)}
                  onChange={(e) =>
                    setDraft({ ...draft, providers: toggle(draft.providers, p, e.target.checked) })
                  }
                />
                <span>{PROVIDER_LABEL[p]}</span>
              </label>
            ))}
          </div>
        </fieldset>
        <p className={styles.muted}>{t('perm.recipes')}</p>
        {problem ? <InlineAlert tone={problem.tone} heading={problem.text} /> : null}
        <SectionFooter
          note={t('perm.revision', {
            n: formatNumber(bundle.revision),
            time: formatDateTime(bundle.updated_at),
          })}
        >
          <Button type="submit" variant="primary" loading={busy} disabled={busy}>
            {t('perm.save')}
          </Button>
        </SectionFooter>
      </Section>
      <StatusToast message={toast} onDone={() => setToast(null)} />
    </Page>
  );
}
