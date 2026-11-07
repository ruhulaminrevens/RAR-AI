import { describe, expect, it } from 'vitest';
import {
  actionHash,
  buildTaskScope,
  EMPTY_POLICY,
  evaluateAction,
  exceedsLocalCeiling,
  narrowPolicyToManifest,
  parsePolicyRules,
  parseTaskScope,
  type PolicyRules,
  type TaskScope,
} from '../../shared/agent/policy';
import {
  isWithinSubtree,
  parsePublicUrl,
  parseRelativePath,
  parseToolAction,
  type ToolAction,
} from '../../shared/agent/tools';
import type { DeviceManifest } from '../../shared/contracts/devices';

// T31: typed tool registry, local/server/task intersection and exact action hashing.

const H = 'a'.repeat(64);
const MANIFEST: DeviceManifest = {
  schema_version: 1,
  companion_version: '0.1.0',
  workspaces: [
    { id: 'ws-accounts', label: 'হিসাব' },
    { id: 'ws-other', label: 'অন্য' },
  ],
  tools: [
    { id: 'files.list', schema_hash: H },
    { id: 'files.read_text', schema_hash: H },
    { id: 'files.write_new', schema_hash: H },
    { id: 'web.read_public', schema_hash: H },
  ],
};
const POLICY: PolicyRules = {
  schema_version: 1,
  workspaces: [{ id: 'ws-accounts', read: ['বিক্রি'], write_new: ['আউটপুট'] }],
  web_origins: ['https://www.bb.org.bd'],
  recipes: [],
  providers: ['openrouter'],
  data_categories: ['file_names', 'file_text', 'web_text'],
};

function action(tool: string, args: Record<string, unknown>): ToolAction {
  const parsed = parseToolAction(tool, args);
  if (!parsed.ok) throw new Error(`invalid ${tool}`);
  return parsed.value;
}

function scope(over: Partial<TaskScope> = {}): TaskScope {
  const built = buildTaskScope(POLICY, MANIFEST, {
    workspace_id: 'ws-accounts',
    provider_id: 'openrouter',
    data_policy_version: '2026-11-07',
  });
  if (!built.ok) throw new Error('scope');
  return { ...built.scope, ...over };
}

describe('tool registry v1', () => {
  it('accepts Bengali relative paths and refuses every escape shape from the T28 probe', () => {
    expect(parseRelativePath('বিক্রি/অক্টোবর ২০২৬.csv')).toEqual({
      ok: true,
      value: 'বিক্রি/অক্টোবর ২০২৬.csv',
    });
    expect(parseRelativePath('', true)).toEqual({ ok: true, value: '' });
    for (const bad of [
      '',
      '/etc/passwd',
      'C:/Windows',
      'c:secret.txt',
      '\\\\server\\share',
      'a\\b.txt',
      '../outside.txt',
      'a/../../b',
      './a',
      'a//b',
      'a/',
      'file.txt:hidden', // alternate data stream
      'CON.txt',
      'nul',
      'Lpt1.log',
      'COM9',
      'name.', // trailing dot
      'name ', // trailing space
      ' lead',
      'a\u0000b',
      'a*b',
      'x'.repeat(261),
    ]) {
      expect(parseRelativePath(bad).ok, JSON.stringify(bad)).toBe(false);
    }
  });

  it('matches subtrees case-insensitively and only on segment boundaries', () => {
    expect(isWithinSubtree('বিক্রি/a.csv', 'বিক্রি')).toBe(true);
    expect(isWithinSubtree('Sales/a.csv', 'sales')).toBe(true);
    expect(isWithinSubtree('sales-old/a.csv', 'sales')).toBe(false);
    expect(isWithinSubtree('anything', '')).toBe(true);
  });

  it('allows only public https URLs', () => {
    expect(parsePublicUrl('https://www.bb.org.bd/en/index.php').ok).toBe(true);
    for (const bad of [
      'http://www.bb.org.bd/',
      'https://user:pw@example.com/',
      'https://127.0.0.1/',
      'https://[::1]/',
      'https://localhost/',
      'https://printer.local/',
      'https://intranet/',
      'https://example.com/#frag',
      'file:///C:/x',
      'javascript:alert(1)',
    ])
      expect(parsePublicUrl(bad).ok, bad).toBe(false);
  });

  it('refuses unknown tools and any extra field, including a model trying to approve itself', () => {
    expect(parseToolAction('shell.run', { cmd: 'dir' }).ok).toBe(false);
    expect(parseToolAction('files.read_text', { workspace_id: 'ws', path: 'a.txt', approved: true }).ok).toBe(
      false,
    );
    expect(parseToolAction('files.read_text', { workspace_id: 'ws', path: 'a.txt', scope: 'all' }).ok).toBe(
      false,
    );
    expect(
      parseToolAction('files.write_new', {
        workspace_id: 'ws',
        path: 'a.txt',
        content_sha256: H,
        content_bytes: 262_145,
      }).ok,
    ).toBe(false);
    expect(parseToolAction('project.run_recipe', { workspace_id: 'ws', recipe_id: 'Build; rm -rf' }).ok).toBe(
      false,
    );
    expect(parseToolAction('files.list', { workspace_id: 'ws', path: '' }).ok).toBe(true);
    expect(parseToolAction('files.read_text', { workspace_id: 'ws', path: '' }).ok).toBe(false);
  });
});

describe('policy rules and the local ceiling', () => {
  it('parses v1 strictly; the pairing default {} is the empty policy', () => {
    expect(parsePolicyRules({})).toEqual({ ok: true, value: EMPTY_POLICY });
    expect(parsePolicyRules(POLICY).ok).toBe(true);
    for (const bad of [
      { ...POLICY, extra: 1 },
      { ...POLICY, web_origins: ['https://www.bb.org.bd/path'] },
      { ...POLICY, web_origins: ['http://example.com'] },
      { ...POLICY, providers: ['openai'] },
      { ...POLICY, data_categories: ['passwords'] },
      { ...POLICY, workspaces: [{ id: 'ws', read: ['../up'], write_new: [] }] },
      { ...POLICY, workspaces: [{ id: 'ws', read: ['A', 'a'], write_new: [] }] },
      { ...POLICY, recipes: [{ workspace_id: 'ws', recipe_id: 'X Y' }] },
    ])
      expect(parsePolicyRules(bad).ok, JSON.stringify(bad).slice(0, 80)).toBe(false);
  });

  it('never lets the server grant more than the computer offers', () => {
    expect(exceedsLocalCeiling(POLICY, MANIFEST)).toBe(false);
    expect(
      exceedsLocalCeiling({ ...POLICY, workspaces: [{ id: 'ws-new', read: [''], write_new: [] }] }, MANIFEST),
    ).toBe(true);
    expect(
      exceedsLocalCeiling(
        { ...POLICY, recipes: [{ workspace_id: 'ws-accounts', recipe_id: 'build' }] },
        MANIFEST,
      ),
    ).toBe(true);
    const noWeb = { ...MANIFEST, tools: MANIFEST.tools.filter((t) => t.id !== 'web.read_public') };
    expect(exceedsLocalCeiling(POLICY, noWeb)).toBe(true);
    // A narrower manifest narrows the policy; nothing is ever added.
    const narrowed = narrowPolicyToManifest(POLICY, {
      ...noWeb,
      workspaces: [MANIFEST.workspaces[1] ?? { id: 'x', label: 'x' }],
    });
    expect(narrowed.workspaces).toEqual([]);
    expect(narrowed.web_origins).toEqual([]);
    expect(narrowPolicyToManifest(EMPTY_POLICY, MANIFEST)).toEqual(EMPTY_POLICY);
  });

  it('snapshots one workspace and provider into the task scope', () => {
    const s = scope();
    expect(s).toEqual({
      schema_version: 1,
      workspace_id: 'ws-accounts',
      tools: ['files.list', 'files.read_text', 'files.write_new', 'web.read_public'],
      providers: ['openrouter'],
      data_categories: ['file_names', 'file_text', 'web_text'],
      web_origins: ['https://www.bb.org.bd'],
      data_policy_versions: { openrouter: '2026-11-07' },
    });
    expect(parseTaskScope(s)).toEqual({ ok: true, value: s });
    // A data-policy version for a provider outside the scope is refused.
    expect(parseTaskScope({ ...s, data_policy_versions: { groq: '2026-11-07' } }).ok).toBe(false);
    expect(
      buildTaskScope(POLICY, MANIFEST, {
        workspace_id: 'ws-other',
        provider_id: 'openrouter',
        data_policy_version: '2026-11-07',
      }),
    ).toEqual({ ok: false, reason: 'workspace' });
    expect(
      buildTaskScope(POLICY, MANIFEST, {
        workspace_id: 'ws-accounts',
        provider_id: 'groq',
        data_policy_version: '2026-11-07',
      }),
    ).toEqual({
      ok: false,
      reason: 'provider',
    });
  });
});

describe('evaluateAction: allowed / approval required / denied', () => {
  const ctx = { manifest: MANIFEST, scope: scope(), policy: POLICY };
  const cases: [string, Record<string, unknown>, string][] = [
    ['files.read_text', { workspace_id: 'ws-accounts', path: 'বিক্রি/অক্টোবর.csv' }, 'allowed'],
    ['files.list', { workspace_id: 'ws-accounts', path: 'বিক্রি' }, 'allowed'],
    ['files.read_text', { workspace_id: 'ws-accounts', path: 'বেতন/গোপন.csv' }, 'approval_required'],
    [
      'files.write_new',
      { workspace_id: 'ws-accounts', path: 'আউটপুট/মোট.csv', content_sha256: H, content_bytes: 10 },
      'allowed',
    ],
    [
      'files.write_new',
      { workspace_id: 'ws-accounts', path: 'বিক্রি/নতুন.csv', content_sha256: H, content_bytes: 10 },
      'approval_required',
    ],
    ['web.read_public', { url: 'https://www.bb.org.bd/en/' }, 'allowed'],
    ['web.read_public', { url: 'https://example.com/' }, 'denied:outside_scope'],
    ['files.read_text', { workspace_id: 'ws-other', path: 'a.txt' }, 'denied:outside_scope'],
    ['project.run_recipe', { workspace_id: 'ws-accounts', recipe_id: 'build' }, 'denied:unsupported_tool'],
  ];
  for (const [tool, args, expected] of cases) {
    it(`${tool} ${JSON.stringify(args).slice(0, 60)} -> ${expected}`, () => {
      const d = evaluateAction(action(tool, args), ctx);
      expect(d.decision === 'denied' ? `denied:${d.reason}` : d.decision).toBe(expected);
    });
  }

  it('denies what the task scope does not include even if the policy later grants it', () => {
    const narrowScope = scope({ tools: ['files.list'], data_categories: ['file_names'] });
    expect(
      evaluateAction(action('files.read_text', { workspace_id: 'ws-accounts', path: 'বিক্রি/a.csv' }), {
        ...ctx,
        scope: narrowScope,
      }),
    ).toEqual({
      decision: 'denied',
      reason: 'outside_scope',
    });
    const noText = scope({ data_categories: ['file_names'] });
    expect(
      evaluateAction(action('files.read_text', { workspace_id: 'ws-accounts', path: 'বিক্রি/a.csv' }), {
        ...ctx,
        scope: noText,
      }).decision,
    ).toBe('denied');
  });
});

describe('actionHash', () => {
  it('changes with every bound field', async () => {
    const a = action('files.read_text', { workspace_id: 'ws-accounts', path: 'বিক্রি/a.csv' });
    const base = {
      taskId: '11111111-1111-4111-8111-111111111111',
      planRevision: 1,
      deviceId: '22222222-2222-4222-8222-222222222222',
      policyRevision: 3,
      action: a,
    };
    const h = await actionHash(base);
    expect(h).toMatch(/^[0-9a-f]{64}$/);
    expect(await actionHash({ ...base })).toBe(h);
    const variants = [
      { ...base, taskId: '33333333-3333-4333-8333-333333333333' },
      { ...base, planRevision: 2 },
      { ...base, deviceId: '44444444-4444-4444-8444-444444444444' },
      { ...base, policyRevision: 4 },
      { ...base, action: action('files.read_text', { workspace_id: 'ws-accounts', path: 'বিক্রি/b.csv' }) },
      { ...base, action: action('files.list', { workspace_id: 'ws-accounts', path: 'বিক্রি/a.csv' }) },
    ];
    const hashes = await Promise.all(variants.map((v) => actionHash(v)));
    expect(new Set([h, ...hashes]).size).toBe(variants.length + 1);
  });
});
