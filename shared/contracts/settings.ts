/** Owner bootstrap and preference contracts (docs/04_TRD.md "Common API rules"). */
export const THEMES = ['system', 'light', 'dark'] as const;
export const LOCALES = ['bn', 'en'] as const;

export type Theme = (typeof THEMES)[number];
export type Locale = (typeof LOCALES)[number];

/** GET /api/v1/me — sanitized bootstrap: no identity token, sub or email. */
export interface MeDto {
  owner: true;
  display_name: 'Owner';
}

/** GET/PATCH /api/v1/settings result. */
export interface SettingsDto {
  theme: Theme;
  locale: Locale;
  revision: number;
}

/** PATCH /api/v1/settings body: strict, all fields required. */
export interface SettingsPatch {
  theme: Theme;
  locale: Locale;
  expected_revision: number;
}
