import type { SupabaseClient } from '@supabase/supabase-js';
import { encryptApiKey } from '@/lib/api-key-crypto';
import { describeCatalogModel } from '@/lib/model-catalog';
import { parseCatalogChange, type CatalogAction, type CatalogProvider, type ManagedCatalog } from '@/lib/model-management';
import type { AiModel } from '@/lib/models';
import { checkOrigin, errorResponse, HttpError, json, readJson, requireSuperadmin } from '@/lib/server';
import { withStudioTelemetry } from '@/lib/telemetry';

const providerFields = 'id,name,provider,api_base_url,catalog_revision';
const modelFields = 'id,name,model_id,provider,api_base_url,has_api_key,provider_id,catalog_revision';
const setupMessage = 'Models & providers requires the Prompt Studio catalog database setup.';
const missingSetup = new Set(['42P01', '42703', '42883', 'PGRST202', 'PGRST204', 'PGRST205']);

function catalogError(code: string, message: string) {
  if (missingSetup.has(code)) return new HttpError(503, setupMessage);
  if (code === '42501') return new HttpError(403, 'You do not have access to manage the model catalog.');
  return new HttpError(502, message);
}

async function GETHandler() {
  try {
    const { client } = await requireSuperadmin();
    const { data: models, error: modelError } = await client.from('ai_models').select(modelFields).order('name').order('id');
    if (modelError) throw catalogError(modelError.code, 'Could not load the shared models.');
    const { data: providers, error: providerError } = await client.from('ai_model_providers').select(providerFields).order('name').order('id');
    if (providerError) throw catalogError(providerError.code, 'Could not load the shared providers.');

    const result: ManagedCatalog = {
      providers: providers.map(({ id, name, provider, api_base_url, catalog_revision }) => ({ id, name, provider, api_base_url, catalog_revision })),
      models: await Promise.all(models.map(async row => ({
        ...await describeCatalogModel(client, row as AiModel),
        provider_id: row.provider_id,
        catalog_revision: row.catalog_revision,
      }))),
    };
    return json(result);
  } catch (error) {
    return errorResponse(error);
  }
}

async function selectedProvider(client: SupabaseClient, id: string): Promise<CatalogProvider> {
  const { data, error } = await client.from('ai_model_providers').select(providerFields).eq('id', id).maybeSingle();
  if (error) throw catalogError(error.code, 'Could not load the selected provider.');
  if (!data) throw new HttpError(409, 'This provider no longer exists. Refresh the catalog and choose another provider.');
  return data;
}

async function mutate(request: Request, action: CatalogAction) {
  try {
    checkOrigin(request);
    const { client } = await requireSuperadmin();
    const input = await readJson(request);
    let change;
    try { change = parseCatalogChange(input, action); }
    catch (error) { throw new HttpError(400, error instanceof Error ? error.message : 'Invalid catalog entry.'); }

    const id = change.id ?? crypto.randomUUID();
    let values: Record<string, unknown> = {};
    if (change.action !== 'delete') {
      if (change.resource === 'provider') {
        values = change.values;
      } else {
        const { name, model_id, provider_id, api_key } = change.values;
        const provider = await selectedProvider(client, provider_id);
        if (provider.provider === 'gemini' && !/^gemini-[a-zA-Z0-9.-]+$/.test(model_id)) throw new HttpError(400, 'Gemini model IDs must start with gemini-.');
        if (provider.provider === 'openai_compatible' && (api_key === null || (action === 'create' && api_key === undefined))) {
          throw new HttpError(400, 'Enter an API key for this OpenAI-compatible model.');
        }
        values = { name, model_id, provider_id, provider_revision: provider.catalog_revision };
        if (api_key === null) values.encrypted_api_key = null;
        if (typeof api_key === 'string') {
          const { provider: type, api_base_url } = provider;
          try { values.encrypted_api_key = encryptApiKey(api_key, { id, name, model_id, provider: type, api_base_url }); }
          catch { throw new HttpError(503, 'Set AI_MODEL_ENCRYPTION_KEY on the Prompt Studio server to save model API keys.'); }
        }
      }
    }

    const { data, error } = await client.rpc('prompt_studio_mutate_model_catalog', {
      p_resource: change.resource,
      p_action: action,
      p_id: id,
      p_revision: change.revision,
      p_values: values,
    });
    if (error) {
      const { code } = error;
      if (code === 'P0002') throw new HttpError(404, `This ${change.resource} no longer exists. Refresh the catalog.`);
      if (code === '40001' || code === '40P01') throw new HttpError(409, 'The catalog changed during this request. Refresh it and try again.');
      if (code === '23505') throw new HttpError(409, change.resource === 'model'
        ? 'This model ID is already registered for the selected provider.'
        : 'A provider is already registered for this API type and endpoint.');
      if (code === '23503') throw new HttpError(409, change.resource === 'model'
        ? 'This model is in use or its selected provider changed. Check saved chains, app defaults, and the selected provider.'
        : 'This provider still has models. Move or remove them before changing its API type or URL or deleting it.');
      if (code === '22023' || code === '23514') throw new HttpError(400, change.resource === 'model'
        ? 'Check the model details. When changing its provider or model ID, replace or clear the saved API key.'
        : 'Check the provider name, API type, and URL.');
      throw catalogError(code, 'Could not save the model catalog change.');
    }
    if (data?.id !== id) throw new HttpError(502, 'Could not confirm the model catalog change. Refresh the catalog.');
    return json({ id }, action === 'create' ? 201 : 200);
  } catch (error) {
    return errorResponse(error);
  }
}

export const GET = withStudioTelemetry('studio.model_catalog', 'GET', 'request', GETHandler);
export const POST = withStudioTelemetry('studio.model_catalog', 'POST', 'request', (request: Request) => mutate(request, 'create'));
export const PATCH = withStudioTelemetry('studio.model_catalog', 'PATCH', 'request', (request: Request) => mutate(request, 'update'));
export const DELETE = withStudioTelemetry('studio.model_catalog', 'DELETE', 'request', (request: Request) => mutate(request, 'delete'));
