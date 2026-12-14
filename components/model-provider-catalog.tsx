'use client';

import { useRouter } from 'next/navigation';
import { useCallback, useEffect, useRef, useState, type FormEvent } from 'react';
import type { Chain } from '@/lib/domain';
import type { CatalogProvider, ManagedCatalog, ManagedCatalogModel } from '@/lib/model-management';
import { PROVIDERS, type AiProvider } from '@/lib/models';
import styles from './model-provider-catalog.module.css';

type Change =
  | { resource: 'model' | 'provider'; mode: 'add' }
  | { resource: 'model'; mode: 'edit' | 'delete'; item: ManagedCatalogModel; inUse: boolean }
  | { resource: 'provider'; mode: 'edit' | 'delete'; item: CatalogProvider; inUse: boolean };

const catalogPath = '/api/model-catalog';
const errorMessage = (error: unknown, fallback: string) => error instanceof Error ? error.message : fallback;

function useCatalogRequest() {
  const router = useRouter();
  return useCallback(async function requestCatalog<T>(init?: RequestInit): Promise<T> {
    const response = await fetch(catalogPath, { ...init, cache: 'no-store' });
    const data = await response.json().catch(() => null);
    if (response.status === 401) router.replace('/login');
    if (!response.ok || !data) throw new Error(data?.error ?? 'Could not complete the catalog request.');
    return data;
  }, [router]);
}

function CatalogDialog({ change, providers, onClose, onSave }: {
  change: Change;
  providers: CatalogProvider[];
  onClose: () => void;
  onSave: () => void;
}) {
  const requestCatalog = useCatalogRequest();
  const dialog = useRef<HTMLDialogElement>(null);
  const pending = useRef(false);
  const existing = change.mode === 'add' ? undefined : change.item;
  const existingModel = change.resource === 'model' && change.mode !== 'add' ? change.item : undefined;
  const deleting = change.mode === 'delete';
  const inUse = change.mode !== 'add' && change.inUse;
  const [providerId, setProviderId] = useState(existingModel?.provider_id ?? providers[0]?.id ?? '');
  const [providerType, setProviderType] = useState<AiProvider>(existing?.provider ?? 'openai_compatible');
  const [modelId, setModelId] = useState(existingModel?.model_id ?? '');
  const [keyAction, setKeyAction] = useState<'keep' | 'clear'>('keep');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');

  const selectedProvider = providers.find(item => item.id === providerId);
  const customModel = selectedProvider?.provider === 'openai_compatible';
  const modelIdentityChanged = Boolean(existingModel && (providerId !== existingModel.provider_id || modelId.trim() !== existingModel.model_id));
  const keyRequired = customModel && (!existingModel?.has_api_key || modelIdentityChanged);
  const canClearKey = existingModel?.has_api_key && !customModel && !modelIdentityChanged;
  const clearingKey = canClearKey && keyAction === 'clear';
  const action = change.mode === 'add' ? 'Add' : deleting ? 'Delete' : 'Edit';
  let keyHelp = 'Leave blank to use the provider’s server key, if configured.';
  if (keyRequired) keyHelp = 'Enter the API key for this OpenAI-compatible provider.';
  else if (modelIdentityChanged && existingModel?.has_api_key) keyHelp = 'Leave blank to remove the saved key and use the provider’s server key, if configured.';
  else if (clearingKey) keyHelp = 'The model will use the provider’s server key, if configured.';
  else if (existingModel?.has_api_key) keyHelp = 'Leave blank to keep the saved API key.';

  useEffect(() => {
    const element = dialog.current;
    element?.showModal();
    return () => element?.close();
  }, []);

  async function save(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (pending.current) return;

    const form = new FormData(event.currentTarget);
    const target = existing ? { id: existing.id, revision: existing.catalog_revision } : {};
    const name = String(form.get('name') ?? '').trim();
    const apiKey = String(form.get('api_key') ?? '').trim();
    const modelValues = {
      name,
      provider_id: providerId,
      model_id: modelId.trim(),
      api_key: apiKey || (clearingKey || (modelIdentityChanged && !customModel) ? null : undefined),
    };
    const providerValues = {
      name,
      provider: providerType,
      api_base_url: providerType === 'openai_compatible' ? String(form.get('api_base_url') ?? '').trim() : null,
    };

    pending.current = true;
    setBusy(true);
    setError('');
    try {
      await requestCatalog<{ id: string }>({
        method: deleting ? 'DELETE' : existing ? 'PATCH' : 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          resource: change.resource,
          ...target,
          ...(deleting ? {} : change.resource === 'model' ? modelValues : providerValues),
        }),
      });
      dialog.current?.close();
      onSave();
    } catch (error) {
      setError(errorMessage(error, `Could not ${action.toLowerCase()} this ${change.resource}.`));
    } finally {
      pending.current = false;
      setBusy(false);
    }
  }

  return (
    <dialog
      ref={dialog}
      className={`draft-dialog ${styles.dialog}`}
      aria-labelledby="catalog-dialog-heading"
      onCancel={event => {
        event.preventDefault();
        if (!pending.current) onClose();
      }}
    >
      <form className={`draft-editor ${styles.form}`} onSubmit={save} aria-busy={busy}>
        <h2 id="catalog-dialog-heading">{action} {change.resource}{deleting ? '?' : ''}</h2>
        {deleting ? (
          <p>“{existing?.name}” will be permanently removed from the shared catalog.</p>
        ) : (
          <>
            <label>
              {change.resource === 'model' ? 'Model name' : 'Provider name'}
              <input name="name" defaultValue={existing?.name} required maxLength={80} disabled={busy} autoFocus />
            </label>
            {change.resource === 'model' ? (
              <>
                <label>
                  Provider
                  <select value={providerId} required disabled={busy || inUse} onChange={event => setProviderId(event.target.value)}>
                    <option value="" disabled>Choose a provider</option>
                    {providers.map(provider => <option key={provider.id} value={provider.id}>{provider.name}</option>)}
                  </select>
                </label>
                <label>
                  Model ID
                  <input value={modelId} onChange={event => setModelId(event.target.value)} required maxLength={100} disabled={busy || inUse} placeholder="Exact model ID from the provider" spellCheck={false} />
                </label>
                {inUse && <p className={styles.help}>Reassign this model’s saved chain steps to change its provider or model ID.</p>}
                <label>
                  {existingModel?.has_api_key ? 'Replacement API key' : 'API key'}
                  <input
                    name="api_key"
                    type="password"
                    autoComplete="new-password"
                    required={keyRequired}
                    maxLength={4096}
                    disabled={busy || clearingKey}
                    aria-describedby="catalog-key-help"
                  />
                </label>
                <p className={styles.help} id="catalog-key-help">{keyHelp}</p>
                {canClearKey && (
                  <label className={styles.checkbox}>
                    <input type="checkbox" checked={clearingKey} onChange={event => setKeyAction(event.target.checked ? 'clear' : 'keep')} disabled={busy} />
                    Remove saved API key
                  </label>
                )}
              </>
            ) : (
              <>
                <label>
                  API type
                  <select value={providerType} disabled={busy || inUse} onChange={event => setProviderType(event.target.value as AiProvider)}>
                    {Object.entries(PROVIDERS).map(([value, label]) => <option key={value} value={value}>{label}</option>)}
                  </select>
                </label>
                {providerType === 'openai_compatible' && (
                  <label>
                    API base URL
                    <input name="api_base_url" type="url" defaultValue={existing?.api_base_url ?? ''} required maxLength={500} disabled={busy} readOnly={inUse} placeholder="https://api.provider.com/v1" spellCheck={false} />
                  </label>
                )}
                {inUse && <p className={styles.help}>Reassign this provider’s models to change its API type or base URL.</p>}
              </>
            )}
          </>
        )}
        {error && <p className="error" role="alert">{error}</p>}
        <div className="actions draft-editor-footer">
          <button type="button" className="secondary" onClick={onClose} disabled={busy} autoFocus={deleting}>Cancel</button>
          <button type="submit" className={deleting ? 'danger-button' : 'primary'} disabled={busy}>
            {busy ? (deleting ? 'Deleting…' : 'Saving…') : `${change.mode === 'edit' ? 'Save' : action} ${change.resource}`}
          </button>
        </div>
      </form>
    </dialog>
  );
}

export default function ModelProviderCatalog({ chains, onModelsChanged }: {
  chains: Chain[];
  onModelsChanged: () => Promise<void>;
}) {
  const requestCatalog = useCatalogRequest();
  const heading = useRef<HTMLHeadingElement>(null);
  const [catalog, setCatalog] = useState<ManagedCatalog | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState('');
  const [editorError, setEditorError] = useState('');
  const [notice, setNotice] = useState('');
  const [change, setChange] = useState<Change | null>(null);

  useEffect(() => {
    const controller = new AbortController();
    requestCatalog<ManagedCatalog>({ signal: controller.signal })
      .then(value => { if (!controller.signal.aborted) setCatalog(value); })
      .catch(error => { if (!controller.signal.aborted) setError(errorMessage(error, 'Could not load the catalog.')); })
      .finally(() => { if (!controller.signal.aborted) setLoading(false); });
    return () => controller.abort();
  }, [requestCatalog]);

  async function refresh() {
    setLoading(true);
    setError('');
    setEditorError('');
    const [catalogResult, editorResult] = await Promise.allSettled([requestCatalog<ManagedCatalog>(), onModelsChanged()]);
    if (catalogResult.status === 'fulfilled') setCatalog(catalogResult.value);
    else setError(errorMessage(catalogResult.reason, 'Could not refresh the catalog.'));
    if (editorResult.status === 'rejected') setEditorError('Could not refresh the chain editor’s models. Try refreshing again.');
    setLoading(false);
  }

  function onSave() {
    if (!change) return;
    const noun = change.resource === 'model' ? 'Model' : 'Provider';
    setNotice(`${noun} ${change.mode === 'add' ? 'added' : change.mode === 'edit' ? 'updated' : 'deleted'}.`);
    setChange(null);
    if (change.mode === 'delete') heading.current?.focus();
    void refresh();
  }

  const providers = catalog?.providers ?? [];
  const models = catalog?.models ?? [];
  const providersById = new Map(providers.map(provider => [provider.id, provider]));
  const providerModels = new Map<string, number>();
  for (const model of models) providerModels.set(model.provider_id, (providerModels.get(model.provider_id) ?? 0) + 1);
  const savedSteps = chains.flatMap(chain => chain.prompt_chain_steps);
  const linkedModelIds = new Set(savedSteps.map(step => step.model_id));
  const legacyGeminiSlugs = new Set(savedSteps.filter(step => !step.model_id).map(step => step.model));
  const busy = loading || Boolean(error);

  return (
    <div aria-busy={loading}>
      <header className={`page-heading ${styles.heading}`}>
        <div>
          <h1 ref={heading} tabIndex={-1}>Models &amp; providers<span className="heading-dot">.</span></h1>
          <p>Manage the shared LLM catalog used by prompt chains.</p>
        </div>
        <button type="button" className="secondary small" disabled={loading} onClick={refresh}>{loading ? 'Refreshing…' : 'Refresh catalog'}</button>
      </header>
      {notice && <p role="status" className="banner success">{notice}</p>}
      {error && <p role="alert" className="banner error">{error}</p>}
      {editorError && <p role="alert" className="banner error">{editorError}</p>}
      {!catalog && loading && <div className="empty"><span className="spinner" aria-hidden="true" />Loading the catalog…</div>}
      {catalog && (
        <div className={styles.sections}>
          <section className="panel" aria-labelledby="catalog-models-heading">
            <div className={styles.sectionHeading}>
              <h2 id="catalog-models-heading">Models</h2>
              <button type="button" className="primary small" disabled={busy || !providers.length} onClick={() => setChange({ resource: 'model', mode: 'add' })}>Add model</button>
            </div>
            {models.length ? (
              <ul className={styles.list}>
                {models.map(model => {
                  const inUse = linkedModelIds.has(model.id) || (model.provider === 'gemini' && legacyGeminiSlugs.has(model.model_id));
                  return (
                    <li key={model.id} className={styles.row}>
                      <div className={styles.details}>
                        <h3>{model.name}</h3>
                        <p className={styles.modelIdentity}><span>{providersById.get(model.provider_id)?.name ?? PROVIDERS[model.provider]}</span><code>{model.model_id}</code></p>
                      </div>
                      <p className={styles.status}>
                        <span className={model.configured ? styles.ready : undefined}>{model.configured ? 'Configured' : 'Needs credentials'}</span>
                        {model.has_api_key ? <span>Saved key</span> : model.configured ? <span>Server key</span> : null}
                        {inUse && <span>Used in a saved chain</span>}
                      </p>
                      <div className={styles.rowActions}>
                        <button type="button" className="secondary small" disabled={busy} aria-label={`Edit model ${model.name}`} onClick={() => setChange({ resource: 'model', mode: 'edit', item: model, inUse })}>Edit</button>
                        <button type="button" className={`secondary small ${styles.delete}`} disabled={busy || inUse} aria-label={`Delete model ${model.name}`} onClick={() => setChange({ resource: 'model', mode: 'delete', item: model, inUse })}>Delete</button>
                      </div>
                    </li>
                  );
                })}
              </ul>
            ) : <p className={styles.empty}>{providers.length ? 'No models have been registered.' : 'Add a provider to register its first model.'}</p>}
          </section>

          <section className="panel" aria-labelledby="catalog-providers-heading">
            <div className={styles.sectionHeading}>
              <h2 id="catalog-providers-heading">Providers</h2>
              <button type="button" className="primary small" disabled={busy} onClick={() => setChange({ resource: 'provider', mode: 'add' })}>Add provider</button>
            </div>
            {providers.length ? (
              <ul className={styles.list}>
                {providers.map(provider => {
                  const linkedModels = providerModels.get(provider.id) ?? 0;
                  const inUse = linkedModels > 0;
                  return (
                    <li key={provider.id} className={styles.row}>
                      <div className={styles.details}>
                        <h3>{provider.name}</h3>
                        <p>{PROVIDERS[provider.provider]}</p>
                        {provider.api_base_url && <p><code>{provider.api_base_url}</code></p>}
                      </div>
                      <p className={styles.status}>{linkedModels} {linkedModels === 1 ? 'linked model' : 'linked models'}</p>
                      <div className={styles.rowActions}>
                        <button type="button" className="secondary small" disabled={busy} aria-label={`Edit provider ${provider.name}`} onClick={() => setChange({ resource: 'provider', mode: 'edit', item: provider, inUse })}>Edit</button>
                        <button type="button" className={`secondary small ${styles.delete}`} disabled={busy || inUse} aria-label={`Delete provider ${provider.name}`} onClick={() => setChange({ resource: 'provider', mode: 'delete', item: provider, inUse })}>Delete</button>
                      </div>
                    </li>
                  );
                })}
              </ul>
            ) : <p className={styles.empty}>No providers have been registered.</p>}
          </section>
        </div>
      )}
      {change && <CatalogDialog change={change} providers={providers} onClose={() => setChange(null)} onSave={onSave} />}
    </div>
  );
}
