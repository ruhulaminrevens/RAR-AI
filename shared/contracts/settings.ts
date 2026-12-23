/** Owner bootstrap and preference contracts (docs/04_TRD.md "Common API rules"). */
export const THEMES = ['system', 'light', 'dark'] as const;
export const LOCALES = ['bn', 'en'] as const;

export type Theme = (typeof THEMES)[number];
export type Locale = (typeof LOCALES)[number];

/** GET /api/v1/me — sanitized bootstrap: no identity token, sub, email or internal ID (ADR11 adds role). */
export interface MeDto {
  owner: boolean;
  role: 'owner' | 'member';
  /** The owner's is 'Owner' until named; a member's is what the owner entered (may be empty). */
  display_name: string;
  /** Changes with every new profile photo; null without one (T149). */
  photo_version: number | null;
}

/** PATCH /api/v1/me body (T149): the person's own name, 1–60 characters. */
export interface ProfilePatch {
  display_name: string;
}

/** GET/PATCH /api/v1/settings result. */
export interface SettingsDto {
  theme: Theme;
  locale: Locale;
  /** Whether saved memory is added to new turns (R31). */
  memory_enabled: boolean;
  revision: number;
}

/** PATCH /api/v1/settings body: strict known fields; theme, locale and expected_revision required. */
export interface SettingsPatch {
  theme: Theme;
  locale: Locale;
  /** Optional (T77): omitted keeps the stored value, so older clients stay valid. */
  memory_enabled?: boolean;
  expected_revision: number;
}
