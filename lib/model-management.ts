import { uuidPattern } from './domain';
import { compatibleBaseUrl, PROVIDERS, type AiProvider, type CatalogModel } from './models';

export type CatalogProvider = {
  id: string;
  name: string;
  provider: AiProvider;
  api_base_url: string | null;
  catalog_revision: number;
};

export type ManagedCatalogModel = CatalogModel & { provider_id: string; catalog_revision: number };
export type ManagedCatalog = { providers: CatalogProvider[]; models: ManagedCatalogModel[] };

type Resource = 'model' | 'provider';
export type CatalogAction = 'create' | 'update' | 'delete';
type Target = { id: string | null; revision: number | null };

type CatalogChange = Target & (
  | { action: 'delete'; resource: Resource }
  | { action: 'create' | 'update'; resource: 'provider'; values: Pick<CatalogProvider, 'name' | 'provider' | 'api_base_url'> }
  | { action: 'create' | 'update'; resource: 'model'; values: { name: string; model_id: string; provider_id: string; api_key?: string | null } }
);

export function parseCatalogChange(input: unknown, action: CatalogAction): CatalogChange {
  if (!input || typeof input !== 'object' || Array.isArray(input)) throw new Error('Enter catalog details.');
  const body = input as Record<string, unknown>;
  const resource = body.resource;
  if (resource !== 'model' && resource !== 'provider') throw new Error('Choose a model or provider.');

  let target: Target = { id: null, revision: null };
  if (action !== 'create') {
    const { id, revision } = body;
    if (typeof id !== 'string' || !uuidPattern.test(id)) throw new Error(`Choose a valid ${resource}.`);
    if (typeof revision !== 'number' || !Number.isSafeInteger(revision) || revision < 1) throw new Error(`Reload the ${resource} before trying again.`);
    target = { id: id.toLowerCase(), revision };
  }
  if (action === 'delete') return { ...target, action, resource };

  const name = typeof body.name === 'string' ? body.name.trim() : '';
  if (!name || [...name].length > 80) throw new Error('Use a name of 1–80 characters.');
  if (resource === 'provider') {
    const provider = body.provider;
    if (typeof provider !== 'string' || !Object.hasOwn(PROVIDERS, provider)) throw new Error('Choose a supported API type.');
    if (provider !== 'openai_compatible' && body.api_base_url) throw new Error('Custom API URLs are only supported for OpenAI-compatible providers.');
    const api_base_url = provider === 'openai_compatible' ? compatibleBaseUrl(body.api_base_url) : null;
    return { ...target, action, resource, values: { name, provider: provider as AiProvider, api_base_url } };
  }

  const modelId = typeof body.model_id === 'string' ? body.model_id.trim() : '';
  if (modelId.length > 100 || !/^[a-zA-Z0-9][a-zA-Z0-9._:/-]*$/.test(modelId) || modelId.includes('://')) {
    throw new Error('Enter the provider’s exact model ID (up to 100 characters).');
  }
  if (typeof body.provider_id !== 'string' || !uuidPattern.test(body.provider_id)) throw new Error('Choose a registered provider.');

  const rawKey = body.api_key;
  const apiKey = typeof rawKey === 'string' ? rawKey.trim() : rawKey;
  if (apiKey !== undefined && apiKey !== null && (
    typeof apiKey !== 'string' || !apiKey || /\s/.test(apiKey) || new TextEncoder().encode(apiKey).length > 4096
  )) throw new Error('Enter a valid API key without spaces (up to 4096 bytes).');

  return { ...target, action, resource, values: { name, model_id: modelId, provider_id: body.provider_id.toLowerCase(), api_key: apiKey } };
}
