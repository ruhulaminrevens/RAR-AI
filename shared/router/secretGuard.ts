/**
 * Chat secret protection (T128a; docs/CHAT_SECRET_PROTECTION_DESIGN.md §3–§4, owner decisions
 * 2026-11-11). Two fixed tiers on the T103 detector:
 *   Block   — api_key, private_key, bearer_token: never sent, never overridable.
 *   Confirm — card_number, password, account_number: sent only after the person confirmed
 *             "not a secret" for this exact text (hash-bound override).
 * Tier membership is a code constant, never a runtime setting. Pure and shared by Worker, web and
 * tests; results carry kinds and counts only, never matched text.
 */
import { detectSecrets, type SecretFinding, type SecretKind } from './dataClass';

export type SecretTier = 'block' | 'confirm';

export const SECRET_TIERS: Readonly<Record<SecretKind, SecretTier>> = Object.freeze({
  api_key: 'block',
  private_key: 'block',
  bearer_token: 'block',
  card_number: 'confirm',
  password: 'confirm',
  account_number: 'confirm',
});

export const CONFIRM_KINDS: readonly SecretKind[] = (Object.keys(SECRET_TIERS) as SecretKind[]).filter(
  (k) => SECRET_TIERS[k] === 'confirm',
);

/** The strongest tier among the findings; a message with both tiers is Block. */
export function secretTier(findings: readonly SecretFinding[]): SecretTier | null {
  if (findings.some((f) => SECRET_TIERS[f.kind] === 'block')) return 'block';
  return findings.length > 0 ? 'confirm' : null;
}

/** Findings over several texts, merged per kind in a fixed order (stable for errors and logs). */
export function detectAll(texts: readonly string[]): SecretFinding[] {
  const counts = new Map<SecretKind, number>();
  for (const t of texts)
    for (const f of detectSecrets(t)) counts.set(f.kind, (counts.get(f.kind) ?? 0) + f.count);
  return (Object.keys(SECRET_TIERS) as SecretKind[])
    .filter((k) => counts.has(k))
    .map((kind) => ({ kind, count: counts.get(kind) ?? 0 }));
}

/**
 * SHA-256 (hex) over the exact message text and attachment texts, in order. The confirmation
 * binds to it: any edit needs a new confirmation. Covers the whole message, never a secret alone.
 */
export async function secretTextHash(text: string, attachmentTexts: readonly string[]): Promise<string> {
  const bytes = new TextEncoder().encode(JSON.stringify([text, ...attachmentTexts]));
  const digest = await crypto.subtle.digest('SHA-256', bytes);
  return Array.from(new Uint8Array(digest), (b) => b.toString(16).padStart(2, '0')).join('');
}

export interface SecretOverride {
  kinds: SecretKind[];
  textSha256: string;
}

export type SecretVerdict =
  | { action: 'allow' }
  | { action: 'allow_override'; kinds: SecretKind[]; findings: SecretFinding[] }
  | { action: 'block' | 'confirm'; findings: SecretFinding[] };

/**
 * Server decision before anything is stored or sent. Block wins over any override. A Confirm hit
 * passes only with an override whose hash matches this exact text and whose kinds are exactly the
 * Confirm kinds found here (the person saw a warning for each, and claims nothing extra).
 */
export async function evaluateSecrets(
  text: string,
  attachmentTexts: readonly string[],
  override: SecretOverride | null,
): Promise<SecretVerdict> {
  const findings = detectAll([text, ...attachmentTexts]);
  const tier = secretTier(findings);
  if (tier === null) return { action: 'allow' };
  if (tier === 'block') return { action: 'block', findings };
  if (!override) return { action: 'confirm', findings };
  const found = findings.map((f) => f.kind);
  const claimed = new Set(override.kinds);
  const sameKinds = claimed.size === found.length && found.every((k) => claimed.has(k));
  if (!sameKinds || override.textSha256 !== (await secretTextHash(text, attachmentTexts))) {
    return { action: 'confirm', findings };
  }
  return { action: 'allow_override', kinds: found, findings };
}

/** True when a stored history turn must never be sent again (Block tier anywhere in it). */
export function blockedHistory(texts: readonly string[]): boolean {
  return secretTier(detectAll(texts)) === 'block';
}
