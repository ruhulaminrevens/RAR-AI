/** GET /api/v1/models (docs/04_TRD.md): only the authorized, verified-free registry subset. */
export interface ModelEntry {
  id: string;
  label: string;
  provider_id: 'openrouter' | 'gemini' | 'groq' | 'cloudflare';
  /** 'image' only for models verified free and image-capable (R30). */
  input_modalities: ('text' | 'image')[];
  free: true;
  /** T32: 'agent' when the model is verified for Agent planning right now (always includes 'chat'). */
  modes?: ('chat' | 'agent')[];
}

export interface ModelList {
  models: ModelEntry[];
  /** UTC ms when the upstream registry snapshot was fetched. */
  checked_at: number;
}
