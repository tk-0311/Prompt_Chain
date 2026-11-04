import type { Step } from './domain';

export const PROVIDERS = { gemini: 'Google Gemini', openai: 'OpenAI', grok: 'Grok (xAI)', anthropic: 'Anthropic', openai_compatible: 'OpenAI-compatible' } as const;
export type AiProvider = keyof typeof PROVIDERS;
export type AiModel = { id: string; name: string; model_id: string; provider: AiProvider; api_base_url?: string | null; has_api_key?: boolean };
export type ModelCatalog = { models: AiModel[] };
export type Capabilities = { text_input: boolean | null; image_input: boolean | null; image_output: boolean | null; source: string | null; checked_at: string | null };
export type CatalogModel = AiModel & { capabilities: Capabilities; configured: boolean; configuration_error?: string };

// Exact provider identities, checked against provider documentation. A similarly
// named model at a different endpoint must never inherit these capabilities.
export function modelCapabilities(model: AiModel): Capabilities {
  let source: string | null = null;
  if (model.provider === 'gemini' && !model.api_base_url && ['gemini-3.1-flash-lite', 'gemini-3.6-flash'].includes(model.model_id)) {
    source = `https://aistudio.google.com/docs/models/${model.model_id}`;
    return { text_input: true, image_input: true, image_output: false, source, checked_at: '2026-11-04' };
  }
  if (model.provider === 'openai_compatible' && model.api_base_url?.replace(/\/+$/, '') === 'https://api.groq.com/openai/v1' && model.model_id === 'openai/gpt-oss-20b') {
    source = 'https://console.groq.com/docs/model/openai/gpt-oss-20b';
    return { text_input: true, image_input: false, image_output: false, source, checked_at: '2026-11-04' };
  }
  return { text_input: null, image_input: null, image_output: null, source: null, checked_at: null };
}
export function inputLabel(model: CatalogModel): string {
  return model.capabilities.image_input === true ? 'Image + text input' : model.capabilities.image_input === false ? 'Text input only' : 'Image support unverified';
}
export function publicModel(model: AiModel): AiModel {
  return { id: model.id, name: model.name, model_id: model.model_id, provider: model.provider, api_base_url: model.api_base_url ?? null, has_api_key: model.has_api_key === true };
}
export function resolveStepModel(step: Step, models: AiModel[]): AiModel {
  // Old snapshots contained only a Gemini slug. Never resolve a custom provider
  // by its slug alone, since multiple endpoints can register the same model ID.
  const model = step.model_id ? models.find(m => m.id === step.model_id) : models.find(m => m.provider === 'gemini' && m.model_id === step.model);
  if (!model) throw new Error(`Choose a registered model for “${step.title || 'Untitled step'}”.`);
  if (step.provider && (step.provider !== model.provider || step.model !== model.model_id || (step.api_base_url ?? null) !== (model.api_base_url ?? null))) {
    throw new Error(`The model used by “${step.title}” has changed. Start a new run with its current configuration.`);
  }
  return model;
}
export function validateModelInput(model: AiModel, images: boolean, outputType: Step['output_type']) {
  const capabilities = modelCapabilities(model);
  if (capabilities.text_input === false) throw new Error(`${model.name} does not accept text prompts.`);
  if (images && capabilities.image_input !== true) throw new Error(capabilities.image_input === false ? `${model.name} accepts text only. Choose an image-capable model or turn off the source image for this step.` : `Image input support for ${model.name} is unverified. Choose a verified image-capable model.`);
  if (outputType === 'image' && (capabilities.image_output !== true || model.provider !== 'gemini')) throw new Error(`${model.name} does not have verified image-generation support. Choose Text output.`);
}
export function prepareSteps(steps: Step[], models: AiModel[]): Step[] {
  let previousActive: Step | undefined;
  return steps.map((step) => {
    const model = resolveStepModel(step, models);
    if (step.enabled !== false) { validateModelInput(model, step.include_image || previousActive?.output_type === 'image', step.output_type); previousActive = step; }
    return { ...step, model_id: model.id, model: model.model_id, provider: model.provider, api_base_url: model.api_base_url ?? null, model_name: model.name };
  });
}

export function compatibleBaseUrl(value: unknown): string {
  if (typeof value !== 'string' || value.length > 500) throw new Error('The model needs a public HTTPS API base URL.');
  let url: URL;
  try { url = new URL(value.trim()); } catch { throw new Error('The model has an invalid API base URL.'); }
  const host = url.hostname.toLowerCase();
  if (url.protocol !== 'https:' || url.username || url.password || url.search || url.hash || url.port || !host.includes('.') || /^[\d.]+$/.test(host) || host.includes(':') || /\.(localhost|local|internal|test|invalid|example)$/.test(host) || host.endsWith('.') || /\/chat\/completions\/?$/.test(url.pathname)) throw new Error('The model needs a public HTTPS base URL without credentials or /chat/completions.');
  return url.href.replace(/\/+$/, '');
}
