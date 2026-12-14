/**
 * Composer secret check (T128b; docs/CHAT_SECRET_PROTECTION_DESIGN.md §4). Advisory and instant:
 * the same shared detector as the server runs on the draft and every attachment text before
 * anything is sent (so no conversation is even created with a secret in its title). The server
 * check (T128a) stays authoritative. Only kinds and counts leave this module, never matched text.
 */
import type { AttachmentInput } from '../../../../shared/contracts/conversations';
import type { SecretFindingDetails } from '../../../../shared/contracts/errors';
import type { SecretFinding, SecretKind } from '../../../../shared/router/dataClass';
import { detectAll, SECRET_TIERS, secretTextHash, secretTier } from '../../../../shared/router/secretGuard';

export interface SecretWarningState {
  tier: 'block' | 'confirm';
  findings: SecretFinding[];
  /** True when the server (not only this device) refused the message. */
  fromServer: boolean;
}

export function attachmentTexts(attachments: readonly AttachmentInput[]): string[] {
  return attachments.map((a) => (a.kind === 'text' ? a.text : ''));
}

/** Local check of exactly what Send would submit. */
export function checkOutgoing(
  text: string,
  attachments: readonly AttachmentInput[],
): SecretWarningState | null {
  const findings = detectAll([text, ...attachmentTexts(attachments)]);
  const tier = secretTier(findings);
  return tier ? { tier, findings, fromServer: false } : null;
}

/** The server's SECRET_* answer as a panel state; Block whenever the server said so. */
export function fromServer(
  code: 'SECRET_BLOCKED' | 'SECRET_CONFIRM_REQUIRED',
  details: SecretFindingDetails,
): SecretWarningState {
  const findings = details.kinds.map((kind, i) => ({
    kind: kind as SecretKind,
    count: details.counts[i] ?? 1,
  }));
  const anyBlock = findings.some((f) => SECRET_TIERS[f.kind] === 'block');
  return { tier: code === 'SECRET_BLOCKED' || anyBlock ? 'block' : 'confirm', findings, fromServer: true };
}

/** "Not a secret — send" exists only for Confirm-tier findings; Block can never be confirmed. */
export function canConfirm(state: SecretWarningState): boolean {
  return state.tier === 'confirm' && state.findings.every((f) => SECRET_TIERS[f.kind] === 'confirm');
}

/** Override for exactly this text and these attachments; any change needs a new confirmation. */
export async function buildOverride(
  state: SecretWarningState,
  text: string,
  attachments: readonly AttachmentInput[],
): Promise<{ kinds: SecretKind[]; text_sha256: string } | null> {
  if (!canConfirm(state)) return null;
  return {
    kinds: state.findings.map((f) => f.kind),
    text_sha256: await secretTextHash(text, attachmentTexts(attachments)),
  };
}

/** Identity of what the panel was opened for; the panel closes when it changes. */
export function outgoingKey(text: string, attachments: readonly AttachmentInput[]): string {
  return JSON.stringify([text, ...attachments.map((a) => (a.kind === 'text' ? [a.id, a.text] : [a.id]))]);
}
