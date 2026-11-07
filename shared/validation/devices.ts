/**
 * Pure validators for the device protocol, shared by Worker and companion (T30).
 * Results never echo raw input; unknown fields are rejected.
 */
import {
  DEVICE_TOKEN_PREFIX,
  FINGERPRINT_CHARS,
  MANIFEST_MAX_WORKSPACES,
  PAIRING_HANDLE_CHARS,
  PAIRING_SECRET_PREFIX,
  type DeviceManifest,
} from '../contracts/devices';
import { AGENT_LIMITS, AGENT_TOOL_IDS, type AgentToolId } from '../limits';
import { nfc } from './normalize';

type Parsed<T> = { ok: true; value: T } | { ok: false };

const isObject = (v: unknown): v is Record<string, unknown> =>
  typeof v === 'object' && v !== null && !Array.isArray(v);
const onlyKeys = (v: Record<string, unknown>, keys: readonly string[]) =>
  Object.keys(v).every((k) => keys.includes(k)) && keys.every((k) => k in v);

const HEX64 = /^[0-9a-f]{64}$/;
const BASE32_RE = /^[A-Z2-7]+$/;
const B64URL43 = /^[A-Za-z0-9_-]{43}$/;
const WORKSPACE_ID = /^[A-Za-z0-9][A-Za-z0-9._-]{0,119}$/;
const VERSION = /^[0-9A-Za-z.+-]{1,40}$/;

export const isHex64 = (v: unknown): v is string => typeof v === 'string' && HEX64.test(v);

/** Canonical JSON: object keys sorted (UTF-16 order), no whitespace; arrays keep order. */
export function canonicalJson(value: unknown): string {
  if (Array.isArray(value)) return `[${value.map(canonicalJson).join(',')}]`;
  if (isObject(value)) {
    return `{${Object.keys(value)
      .sort()
      .map((k) => `${JSON.stringify(k)}:${canonicalJson(value[k])}`)
      .join(',')}}`;
  }
  return JSON.stringify(value);
}

/** Single-line display text, NFC, trimmed, 1..max code points, no control characters. */
export function parseLabel(value: unknown, max: number): Parsed<string> {
  if (typeof value !== 'string') return { ok: false };
  const text = nfc(value).trim();
  const length = [...text].length;
  // eslint-disable-next-line no-control-regex
  if (length < 1 || length > max || /[\u0000-\u001f\u007f\u2028\u2029]/.test(text)) return { ok: false };
  return { ok: true, value: text };
}

export function parseDeviceName(value: unknown): Parsed<string> {
  return parseLabel(value, AGENT_LIMITS.deviceNameMaxChars);
}

/** Owner-typed handle: spaces and hyphens ignored, case-insensitive, 26 base32 characters. */
export function normalizePairingHandle(value: unknown): string | null {
  if (typeof value !== 'string' || value.length > 64) return null;
  const v = value.replace(/[\s-]/g, '').toUpperCase();
  return v.length === PAIRING_HANDLE_CHARS && BASE32_RE.test(v) ? v : null;
}

export function formatPairingHandle(handle: string): string {
  return handle.match(/.{1,5}/g)?.join('-') ?? handle;
}

export function normalizeFingerprint(value: unknown): string | null {
  if (typeof value !== 'string' || value.length > 32) return null;
  const v = value.replace(/[\s-]/g, '').toUpperCase();
  return v.length === FINGERPRINT_CHARS && BASE32_RE.test(v) ? v : null;
}

export function formatFingerprint(fp: string): string {
  return `${fp.slice(0, 4)}-${fp.slice(4)}`;
}

export const isPairingSecret = (v: unknown): v is string =>
  typeof v === 'string' &&
  v.startsWith(PAIRING_SECRET_PREFIX) &&
  B64URL43.test(v.slice(PAIRING_SECRET_PREFIX.length));

export const isDeviceToken = (v: unknown): v is string =>
  typeof v === 'string' &&
  v.startsWith(DEVICE_TOKEN_PREFIX) &&
  B64URL43.test(v.slice(DEVICE_TOKEN_PREFIX.length));

export const isLocalRevision = (v: unknown): v is number =>
  typeof v === 'number' && Number.isSafeInteger(v) && v >= 0 && v <= 1_000_000_000;

/**
 * Workspace manifest v1. Labels are display names, so anything that looks like a path
 * (slash, backslash or colon) is refused: absolute paths never reach the cloud.
 */
export function parseManifest(value: unknown): Parsed<DeviceManifest> {
  if (!isObject(value) || !onlyKeys(value, ['schema_version', 'companion_version', 'workspaces', 'tools']))
    return { ok: false };
  if (value.schema_version !== 1) return { ok: false };
  if (typeof value.companion_version !== 'string' || !VERSION.test(value.companion_version))
    return { ok: false };
  const { workspaces, tools } = value;
  if (!Array.isArray(workspaces) || workspaces.length > MANIFEST_MAX_WORKSPACES) return { ok: false };
  if (!Array.isArray(tools) || tools.length > AGENT_TOOL_IDS.length) return { ok: false };
  const ws: DeviceManifest['workspaces'] = [];
  for (const w of workspaces) {
    if (!isObject(w) || !onlyKeys(w, ['id', 'label'])) return { ok: false };
    if (typeof w.id !== 'string' || !WORKSPACE_ID.test(w.id)) return { ok: false };
    const label = parseLabel(w.label, 60);
    if (!label.ok || /[/\\:]/.test(label.value)) return { ok: false };
    if (ws.some((x) => x.id === w.id)) return { ok: false };
    ws.push({ id: w.id, label: label.value });
  }
  const ts: DeviceManifest['tools'] = [];
  for (const t of tools) {
    if (!isObject(t) || !onlyKeys(t, ['id', 'schema_hash'])) return { ok: false };
    if (!(AGENT_TOOL_IDS as readonly unknown[]).includes(t.id) || !isHex64(t.schema_hash))
      return { ok: false };
    if (ts.some((x) => x.id === t.id)) return { ok: false };
    ts.push({ id: t.id as AgentToolId, schema_hash: t.schema_hash });
  }
  const manifest: DeviceManifest = {
    schema_version: 1,
    companion_version: value.companion_version,
    workspaces: ws,
    tools: ts,
  };
  if (new TextEncoder().encode(canonicalJson(manifest)).byteLength > AGENT_LIMITS.manifestMaxBytes)
    return { ok: false };
  return { ok: true, value: manifest };
}

export { onlyKeys as hasExactKeys, isObject as isPlainRecord };
