/** GET /api/v1/models (docs/04_TRD.md): only the authorized, verified-free registry subset. */
export interface ModelEntry {
  id: string;
  label: string;
  provider_id: 'openrouter' | 'gemini' | 'groq';
  input_modalities: ['text'];
  free: true;
}

export interface ModelList {
  models: ModelEntry[];
  /** UTC ms when the upstream registry snapshot was fetched. */
  checked_at: number;
}
