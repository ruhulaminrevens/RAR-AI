/**
 * Device pairing and machine protocol contracts (T30; docs/04_TRD.md "Machine identity and
 * device protocol", docs/05_Schema.md revision2). Raw secrets exist only in the companion
 * and in the single exchange response; the cloud keeps SHA-256 hashes.
 */
import type { AgentToolId } from '../limits';

/** Device bearer token: `rard_` + base64url(32 random bytes). */
export const DEVICE_TOKEN_PREFIX = 'rard_';
/** Pairing secret: `rarp_` + base64url(32 random bytes); only sent by the companion. */
export const PAIRING_SECRET_PREFIX = 'rarp_';
/** Pairing handle the owner types into the app: 26 base32 characters (130 bits). */
export const PAIRING_HANDLE_CHARS = 26;
/** Comparison code shown on the computer and in the app: 8 base32 characters. */
export const FINGERPRINT_CHARS = 8;
export const MANIFEST_MAX_WORKSPACES = 20;
export const DEVICE_START_MAX_BYTES = 4 * 1024;
export const DEVICE_BODY_MAX_BYTES = 20 * 1024;

/**
 * Workspace manifest v1: what the companion offers, never where it lives. Workspace roots,
 * exclusions and recipes stay in the local profile; the cloud sees IDs, labels and the
 * schema hash of each tool implementation.
 */
export interface DeviceManifest {
  schema_version: 1;
  companion_version: string;
  workspaces: { id: string; label: string }[];
  tools: { id: AgentToolId; schema_hash: string }[];
}

export interface PairingStartBody {
  device_name: string;
  public_fingerprint: string;
  workspace_manifest_hash: string;
}

export interface PairingStartResult {
  pairing_id: string;
  pairing_secret: string;
  expires_at: number;
}

export interface PairingExchangeBody {
  pairing_secret: string;
  manifest: DeviceManifest;
  local_policy_revision: number;
}

export interface PairingExchangeResult {
  device_id: string;
  device_token: string;
}

export interface PairingView {
  pairing_id: string;
  device_name: string;
  fingerprint: string;
  expires_at: number;
}

export interface PairingConfirmBody {
  device_name: string;
  fingerprint: string;
}

export interface HeartbeatBody {
  manifest: DeviceManifest;
  version: string;
  local_policy_revision: number;
  local_stop: boolean;
}

export interface HeartbeatResult {
  server_time: number;
  revoked: false;
  policy_revision: number;
}

export interface DeviceView {
  id: string;
  name: string;
  platform: 'windows';
  status: 'active' | 'revoked';
  revision: number;
  workspaces: { id: string; label: string }[];
  local_stop: boolean;
  last_seen_at: number | null;
  created_at: number;
  revoked_at: number | null;
}
