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

/** T87c: an owner-approved paid model the owner may choose (confirmed before every answer). */
export interface PaidModelEntry {
  id: string;
  label: string;
  provider_id: 'openrouter';
  /** Worst-case reservation for one answer at the approval price, micro-USD. */
  estimate_micro_usd: number;
}

export interface ModelList {
  models: ModelEntry[];
  /** Owner only, and only when paid answers are set up (mode, key, budget, cap); never for members. */
  paid_models?: PaidModelEntry[];
  /** UTC ms when the upstream registry snapshot was fetched. */
  checked_at: number;
}
