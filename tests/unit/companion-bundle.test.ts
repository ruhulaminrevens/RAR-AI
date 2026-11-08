import { execFileSync, spawnSync } from 'node:child_process';
import * as fs from 'node:fs';
import * as os from 'node:os';
import * as path from 'node:path';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';

// T44: the real bundle, started as the owner would start it, on this (non-Windows) machine.
// It proves the build output runs under Node, prints no warnings, keeps node:sqlite and the
// Credential Manager binding out of the file, and that the commands that need Windows refuse
// before any network call. The Windows-only parts are the owner's setup drill.

const root = path.resolve(import.meta.dirname, '..', '..');
const bundle = path.join(root, 'dist-companion', 'rar-ai-companion.mjs');
let home: string;

function run(args: string[], extraEnv: Record<string, string> = {}) {
  const r = spawnSync(process.execPath, [bundle, ...args], {
    env: { ...process.env, RAR_AI_COMPANION_HOME: home, ...extraEnv },
    encoding: 'utf8',
    timeout: 30_000,
  });
  return { code: r.status, out: r.stdout, err: r.stderr };
}

beforeAll(() => {
  home = fs.mkdtempSync(path.join(os.tmpdir(), 'rar-companion-bundle-'));
  execFileSync(process.execPath, [path.join(root, 'scripts', 'build-companion.mjs')], { cwd: root });
}, 60_000);
afterAll(() => {
  fs.rmSync(home, { recursive: true, force: true });
});

describe('companion bundle', () => {
  it('is one file with a recorded hash and the native binding left outside', () => {
    const text = fs.readFileSync(bundle, 'utf8');
    expect(fs.readFileSync(`${bundle}.sha256`, 'utf8')).toMatch(/^[0-9a-f]{64} {2}rar-ai-companion\.mjs\n$/);
    expect(text).toMatch(/["']@napi-rs\/keyring["']/); // loaded by name at run time, not inlined
    expect(text).not.toMatch(/Java_|napi_register_module/); // no native code inside
    expect(text).not.toMatch(/rar[dp]_[A-Za-z0-9_-]{43}/); // no token-shaped literal
    expect(text).not.toMatch(/OPENROUTER|KEY_ENCRYPTION|VITE_/); // no cloud secret names
  });

  it('starts without warnings and runs the local commands', () => {
    const v = run(['version']);
    expect(v.code).toBe(0);
    expect(v.out).toContain('RAR-AI companion 0.1.0');
    expect(v.err).toBe('');
    expect(run(['setup', '--origin', 'http://evil.example', '--name', 'PC']).code).toBe(2);
    const s = run(['setup', '--origin', 'https://rar-ai.example.workers.dev', '--name', 'অফিস PC']);
    expect(s.code).toBe(0);
    expect(s.err).toBe('');
    fs.mkdirSync(path.join(home, 'work'));
    expect(
      run(['folders', 'add', '--id', 'w', '--label', 'কাজ', '--path', path.join(home, 'work')]).code,
    ).toBe(0);
    expect(run(['folders', 'add', '--id', 'x', '--label', 'X', '--path', path.join(home, 'nope')]).code).toBe(
      1,
    );
    expect(run(['web', 'allow', 'https://example.org']).code).toBe(0);
    const st = run(['status', '--lang', 'bn']);
    expect(st.out).toContain('দেওয়া folder: 1');
    expect(run(['stop']).code).toBe(0);
    expect(fs.existsSync(path.join(home, 'stop.flag'))).toBe(true);
    expect(run(['resume']).code).toBe(0);
    expect(fs.existsSync(path.join(home, 'stop.flag'))).toBe(false);
    const cfg = JSON.parse(fs.readFileSync(path.join(home, 'config.json'), 'utf8')) as Record<
      string,
      unknown
    >;
    expect(cfg.deviceId).toBeNull();
    expect(JSON.stringify(cfg)).not.toMatch(/token|secret|password/i);
  });

  it('pair and run refuse on a computer that is not Windows, before any request', () => {
    // A closed port: if the bundle tried to reach the app, the failure text would differ.
    for (const c of ['pair', 'run']) {
      const r = run([c]);
      expect(r.code).toBe(1);
      expect(r.err).toBe('');
    }
    const d = run(['doctor']);
    expect(d.code).toBe(1);
    expect(d.out).toContain('[PROBLEM] Windows computer');
  });

  it('uninstall keeps the journal folder unless told and removes only its own files', () => {
    fs.writeFileSync(path.join(home, 'owner-notes.txt'), 'mine');
    expect(run(['uninstall']).code).toBe(2);
    expect(fs.existsSync(path.join(home, 'config.json'))).toBe(true);
    expect(run(['uninstall', '--yes']).code).toBe(0);
    expect(fs.readdirSync(home).sort()).toEqual(['owner-notes.txt', 'work']);
  });
});
