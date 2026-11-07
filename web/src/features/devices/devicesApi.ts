/**
 * Devices, pairing and permission API client (T42; docs/04_TRD.md owner routes). The browser
 * never sees a device token, a pairing secret, a provider key or a path on the computer: only
 * names, workspace labels/IDs, the short fingerprint and revisions.
 */
import type { PolicyRules } from '../../../../shared/agent/policy';
import type { DeviceView, PairingView } from '../../../../shared/contracts/devices';
import { apiJson, apiSend } from '../../lib/api';

export interface PolicyBundle {
  device_id: string;
  device_revision: number;
  status: string;
  revision: number;
  rules: PolicyRules | null;
  manifest: { workspaces: { id: string; label: string }[]; tools: string[] } | null;
  pending_manifest: {
    workspaces: { id: string; label: string }[];
    tools: string[];
    manifest_hash: string;
  } | null;
  updated_at: number;
}

const enc = encodeURIComponent;

export const listDevices = () => apiJson<{ items: DeviceView[] }>('/api/v1/devices');
export const revokeDevice = (id: string, revision: number) =>
  apiSend<{ revoked: true }>(`/api/v1/devices/${enc(id)}`, 'DELETE', { expected_revision: revision });

export const lookupPairing = (handle: string) => apiJson<PairingView>(`/api/v1/pairing/${enc(handle)}`);
export const confirmPairing = (handle: string, deviceName: string, fingerprint: string) =>
  apiSend<{ confirmed: true }>(`/api/v1/pairing/${enc(handle)}/confirm`, 'POST', {
    device_name: deviceName,
    fingerprint,
  });
export const rejectPairing = (handle: string) =>
  apiSend<{ rejected: true }>(`/api/v1/pairing/${enc(handle)}/reject`, 'POST', {});

export const getPolicy = (id: string) => apiJson<PolicyBundle>(`/api/v1/devices/${enc(id)}/policy`);
export const savePolicy = (id: string, revision: number, rules: PolicyRules) =>
  apiSend<{ revision: number; rules: PolicyRules }>(`/api/v1/devices/${enc(id)}/policy`, 'PATCH', {
    expected_revision: revision,
    rules,
  });
export const acceptManifest = (id: string, revision: number, manifestHash: string) =>
  apiSend<{ accepted: true; policy_revision: number }>(`/api/v1/devices/${enc(id)}/manifest/accept`, 'POST', {
    expected_revision: revision,
    manifest_hash: manifestHash,
  });
