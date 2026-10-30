import { LOCALES, THEMES, type SettingsPatch } from '../../../shared/contracts/settings';
import { hasOnlyKeys, isOneOf, isPlainObject, isRevision, type Parsed } from './common';

const PATCH_KEYS = ['theme', 'locale', 'expected_revision'] as const;

/** PATCH /api/v1/settings: {theme, locale, expected_revision}; strict known fields. */
export function parseSettingsPatch(body: unknown): Parsed<SettingsPatch> {
  if (!isPlainObject(body) || !hasOnlyKeys(body, PATCH_KEYS)) return { ok: false };
  const { theme, locale, expected_revision } = body;
  if (!isOneOf(theme, THEMES) || !isOneOf(locale, LOCALES) || !isRevision(expected_revision)) {
    return { ok: false };
  }
  return { ok: true, value: { theme, locale, expected_revision } };
}
