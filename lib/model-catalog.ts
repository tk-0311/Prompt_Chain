import 'server-only';
import type { SupabaseClient } from '@supabase/supabase-js';
import { decryptApiKey } from './api-key-crypto';
import { modelCapabilities, publicModel, PROVIDERS, compatibleBaseUrl, type AiModel, type CatalogModel } from './models';

const environmentKey = (model: AiModel) => ({ gemini: process.env.GEMINI_API_KEY, openai: process.env.OPENAI_API_KEY, grok: process.env.XAI_API_KEY || process.env.GROK_API_KEY, anthropic: process.env.ANTHROPIC_API_KEY, openai_compatible: undefined })[model.provider];
export async function loadModelApiKey(client: SupabaseClient, model: AiModel): Promise<string> {
  const { data, error } = await client.from('ai_models').select('id,provider,model_id,api_base_url,encrypted_api_key').eq('id', model.id).single();
  if (error || !data) throw new Error(`Could not load credentials for ${model.name}. Refresh the model catalog.`);
  if (data.provider !== model.provider || data.model_id !== model.model_id || (data.api_base_url ?? null) !== (model.api_base_url ?? null)) throw new Error('This model changed. Refresh the catalog and start a new run.');
  const key = data.encrypted_api_key ? decryptApiKey(data.encrypted_api_key, model) : environmentKey(model);
  if (!key) throw new Error(`${model.name} needs an API key. Add it in Models & providers or configure its provider key in Vercel.`);
  return key;
}
export async function loadModelCatalog(client: SupabaseClient) {
  const { data, error } = await client.from('ai_models').select('id,name,model_id,provider,api_base_url,has_api_key').order('name').order('id');
  if (error) throw new Error('Could not load the shared Supabase model catalog.');
  return data.map(row => {
    if (!Object.hasOwn(PROVIDERS, row.provider)) throw new Error('The catalog contains an unsupported provider.');
    if (row.provider === 'openai_compatible') compatibleBaseUrl(row.api_base_url);
    else if (row.api_base_url) throw new Error('Only OpenAI-compatible models can use a custom API URL.');
    return publicModel(row as AiModel);
  });
}
export async function catalogForEditor(client: SupabaseClient) {
  const models = await loadModelCatalog(client);
  const catalog = await Promise.all(models.map(model => describeCatalogModel(client, model)));
  const preferred = catalog.find(m => m.provider === 'gemini' && m.model_id === process.env.GEMINI_MODEL && m.configured) || catalog.find(m => m.configured) || catalog[0];
  return { models: catalog, defaultModel: preferred?.id ?? '', configured: catalog.some(m => m.configured) };
}

export async function describeCatalogModel(client: SupabaseClient, model: AiModel): Promise<CatalogModel> {
  const safeModel = { ...publicModel(model), capabilities: modelCapabilities(model) };
  try {
    await loadModelApiKey(client, model);
    return { ...safeModel, configured: true };
  } catch (error) {
    return { ...safeModel, configured: false, configuration_error: error instanceof Error ? error.message : 'Model credentials are unavailable.' };
  }
}
