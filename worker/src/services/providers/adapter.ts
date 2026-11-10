/**
 * Normalized provider interface (T98; docs/04_TRD.md ADR12 "Inference plane"). Every
 * provider is one adapter with a fixed official origin that turns one NormalizedCall into
 * one request body: exactly one model, never a fallback array, plugin, tool, route or
 * transform, and never an endpoint chosen by the caller. callProvider sends it through the
 * shared stream parser (one upstream request, no hidden retry) and returns the text plus the
 * usage the provider itself reported (null when it reported none — never an estimate).
 * Chat (generation.ts) and the Agent model broker (agentModel.ts) both build bodies here;
 * the Router adds providers only after their T97 gate, as new adapters of this shape.
 */
import type { ProviderId } from '../../../../shared/contracts/conversations';
import { buildCloudflareBody, CLOUDFLARE_API_BASE } from './cloudflare';
import type { PaidPrice } from '../paid/pricing';
import { buildGeminiBody, GEMINI_API_BASE } from './gemini';
import { buildGroqBody, GROQ_API_BASE } from './groq';
import {
  buildCompletionBody,
  buildPaidCompletionBody,
  OPENROUTER_API_BASE,
  type ChatMessage,
  type Fetcher,
  type ImagePart,
} from './openrouter';
import { streamCompletion, type StreamOptions, type StreamOutcome } from './stream';

export interface NormalizedCall {
  modelId: string;
  messages: ChatMessage[];
  maxTokens: number;
  /** One validated JPEG for the final user message (R30); only image-capable adapters accept it. */
  image?: ImagePart | null;
  /** Paid call (ADR10): the approved price ceiling; only adapters with paid support accept it. */
  maxPrice?: PaidPrice;
}

export interface ProviderAdapter {
  id: ProviderId;
  /** Fixed official API base (T97 register); the request URL is always derived from it. */
  base: string;
  supportsImage: boolean;
  supportsPaid: boolean;
  buildBody(call: NormalizedCall): object;
}

export class AdapterRefusal extends Error {
  readonly reason: 'image_unsupported' | 'paid_unsupported' | 'multi_model';
  constructor(reason: AdapterRefusal['reason']) {
    super(reason);
    this.name = 'AdapterRefusal';
    this.reason = reason;
  }
}

/** Keys that would let a provider pick another model, run tools or change the route. */
const FORBIDDEN_KEYS = ['models', 'route', 'fallbacks', 'plugins', 'tools', 'tool_choice', 'transforms'];

/** Fails closed when a built body could reach anything but the one named model. */
export function assertSingleModel(adapter: ProviderAdapter, body: object, modelId: string): void {
  const b = body as Record<string, unknown>;
  if (FORBIDDEN_KEYS.some((k) => k in b)) throw new AdapterRefusal('multi_model');
  const provider = b.provider as Record<string, unknown> | undefined;
  if (provider && Object.keys(provider).some((k) => k !== 'max_price'))
    throw new AdapterRefusal('multi_model');
  // Gemini names the model in the URL path, the OpenAI-style providers in the body.
  if (adapter.id !== 'gemini' && b.model !== modelId) throw new AdapterRefusal('multi_model');
}

const openrouter: ProviderAdapter = {
  id: 'openrouter',
  base: OPENROUTER_API_BASE,
  supportsImage: true,
  supportsPaid: true,
  buildBody(call) {
    if (call.maxPrice) {
      if (call.image) throw new AdapterRefusal('image_unsupported'); // paid Chat is text only (ADR10)
      return buildPaidCompletionBody({
        model: call.modelId,
        messages: call.messages,
        maxTokens: call.maxTokens,
        maxPrice: call.maxPrice,
      });
    }
    return buildCompletionBody({
      model: call.modelId,
      messages: call.messages,
      maxTokens: call.maxTokens,
      image: call.image ?? null,
    });
  },
};

const gemini: ProviderAdapter = {
  id: 'gemini',
  base: GEMINI_API_BASE,
  supportsImage: true,
  supportsPaid: false,
  buildBody(call) {
    if (call.maxPrice) throw new AdapterRefusal('paid_unsupported');
    return buildGeminiBody({
      model: call.modelId,
      messages: call.messages,
      maxTokens: call.maxTokens,
      image: call.image ?? null,
    });
  },
};

const groq: ProviderAdapter = {
  id: 'groq',
  base: GROQ_API_BASE,
  supportsImage: false,
  supportsPaid: false,
  buildBody(call) {
    if (call.maxPrice) throw new AdapterRefusal('paid_unsupported');
    if (call.image) throw new AdapterRefusal('image_unsupported');
    return buildGroqBody({ model: call.modelId, messages: call.messages, maxTokens: call.maxTokens });
  },
};

const cloudflare: ProviderAdapter = {
  id: 'cloudflare',
  base: CLOUDFLARE_API_BASE,
  supportsImage: false,
  supportsPaid: false,
  buildBody(call) {
    if (call.maxPrice) throw new AdapterRefusal('paid_unsupported');
    if (call.image) throw new AdapterRefusal('image_unsupported');
    return buildCloudflareBody({ model: call.modelId, messages: call.messages, maxTokens: call.maxTokens });
  },
};

export const ADAPTERS: Readonly<Record<ProviderId, ProviderAdapter>> = Object.freeze({
  openrouter,
  gemini,
  groq,
  cloudflare,
});

export function adapterFor(id: ProviderId): ProviderAdapter {
  return ADAPTERS[id];
}

/** Builds and checks the body for one call (exported for tests and the existing callers). */
export function buildProviderBody(adapter: ProviderAdapter, call: NormalizedCall): object {
  const body = adapter.buildBody(call);
  assertSingleModel(adapter, body, call.modelId);
  return body;
}

export type CallOptions = Omit<StreamOptions, 'body' | 'provider' | 'model' | 'fetcher' | 'apiKey'> & {
  fetcher: Fetcher;
  apiKey: string;
};

/** Sends an already built and checked body (the egress gate hashes exactly what it sends). */
export function sendProviderBody(
  adapter: ProviderAdapter,
  modelId: string,
  body: object,
  options: CallOptions,
): Promise<StreamOutcome> {
  assertSingleModel(adapter, body, modelId);
  return streamCompletion({ ...options, provider: adapter.id, model: modelId, body });
}

/** One provider call: one body, one upstream request, the provider's own usage report. */
export function callProvider(
  adapter: ProviderAdapter,
  call: NormalizedCall,
  options: CallOptions,
): Promise<StreamOutcome> {
  const body = buildProviderBody(adapter, call);
  return streamCompletion({ ...options, provider: adapter.id, model: call.modelId, body });
}
