'use client';

import { useEffect, useState } from 'react';
import { captionChainProblem, type Assignment, type Surface } from '@/lib/assignments';
import type { Chain } from '@/lib/domain';
import type { CatalogModel } from '@/lib/models';
import ChainId from './chain-id';

type Props = {
  chains: Chain[];
  models: CatalogModel[];
  loading: boolean;
  onRefresh: () => Promise<void>;
  onEdit: (chain: Chain) => void;
};
type Message = { kind: 'error' | 'success'; text: string };
type Assignments = Partial<Record<Surface, Assignment>>;
const applications: { surface: Surface; name: string; detail: string }[] = [
  { surface: 'admin_panel', name: 'HP Admin Panel', detail: 'Caption generation in the admin panel' },
  { surface: 'humor_project', name: 'HumorProject Personal', detail: 'Caption generation in the personal app' },
];

function errorMessage(error: unknown, fallback: string) {
  return error instanceof Error ? error.message : fallback;
}

async function readAssignments(signal?: AbortSignal): Promise<Assignments> {
  const response = await fetch('/api/assignments', { cache: 'no-store', signal });
  const body = await response.json();
  if (!response.ok) throw new Error(body.error || 'Could not load app assignments.');
  return Object.fromEntries((body.assignments as Assignment[]).map(item => [item.surface, item]));
}

export default function ChainAssignments({ chains, models, loading, onRefresh, onEdit }: Props) {
  const [assignments, setAssignments] = useState<Assignments>({});
  const [choices, setChoices] = useState<Partial<Record<Surface, string>>>({});
  const [fetching, setFetching] = useState(true);
  const [loaded, setLoaded] = useState(false);
  const [saving, setSaving] = useState<Surface | null>(null);
  const [loadError, setLoadError] = useState('');
  const [messages, setMessages] = useState<Partial<Record<Surface, Message>>>({});

  useEffect(() => {
    const controller = new AbortController();
    readAssignments(controller.signal)
      .then(value => { setAssignments(value); setLoaded(true); })
      .catch(error => {
        if (!controller.signal.aborted) setLoadError(errorMessage(error, 'Could not load app assignments.'));
      })
      .finally(() => { if (!controller.signal.aborted) setFetching(false); });
    return () => controller.abort();
  }, []);

  async function refresh() {
    setFetching(true);
    setLoadError('');
    setMessages({});
    try {
      await onRefresh();
      setAssignments(await readAssignments());
      setLoaded(true);
    } catch (error) {
      setLoadError(errorMessage(error, 'Could not refresh app assignments.'));
    } finally {
      setFetching(false);
    }
  }

  async function apply(surface: Surface) {
    const current = assignments[surface];
    const selected = chains.find(chain => chain.id === choices[surface]);
    if (!selected || selected.id === current?.chain_id || captionChainProblem(selected, models) || saving || fetching || loading || !loaded || loadError) return;
    setSaving(surface);
    setMessages(previous => ({ ...previous, [surface]: undefined }));
    try {
      const response = await fetch('/api/assignments', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          surface,
          chain_id: selected.id,
          expected_chain_id: current?.chain_id ?? null,
          expected_updated_at: current?.updated_at ?? null,
          chain_revision: selected.revision,
        }),
      });
      const body = await response.json();
      if (response.status === 409) {
        try {
          await onRefresh();
          setAssignments(await readAssignments());
          setMessages(previous => ({ ...previous, [surface]: { kind: 'error', text: 'The chain or app assignment changed. Review the refreshed current chain and your selection, then apply again.' } }));
        } catch (error) {
          setLoadError(errorMessage(error, 'Could not refresh app assignments.'));
          setMessages(previous => ({ ...previous, [surface]: { kind: 'error', text: 'The chain or app assignment changed. Refresh the assignments before trying again.' } }));
        }
        return;
      }
      if (!response.ok) throw new Error(body.error || 'Could not assign this chain.');
      const assignment = body.assignment as Assignment;
      setAssignments(previous => ({ ...previous, [surface]: assignment }));
      setChoices(previous => { const next = { ...previous }; delete next[surface]; return next; });
      setMessages(previous => ({ ...previous, [surface]: { kind: 'success', text: `“${selected.name}” will be used for new caption requests.` } }));
    } catch (error) {
      setMessages(previous => ({ ...previous, [surface]: { kind: 'error', text: errorMessage(error, 'Could not assign this chain.') } }));
    } finally {
      setSaving(null);
    }
  }

  const busy = fetching || loading;
  return <section className="panel chain-assignments" aria-labelledby="chain-assignments-heading" aria-busy={busy}>
    <header className="chain-assignments-header">
      <div>
        <div className="section-label">APP CONNECTIONS</div>
        <h2 id="chain-assignments-heading">Choose each app’s prompt chain</h2>
        <p>Each app uses its assigned chain for new caption requests. Both apps can use the same chain.</p>
      </div>
      <button className="secondary small" type="button" onClick={refresh} disabled={busy || !!saving}>{fetching ? 'Refreshing…' : '↻ Refresh'}</button>
    </header>
    {loadError && <p className="error chain-assignments-error" role="alert">{loadError} Use Refresh to try again.</p>}
    <div className="chain-assignment-list">
      {applications.map(({ surface, name, detail }) => {
        const current = assignments[surface];
        const currentChain = chains.find(chain => chain.id === current?.chain_id);
        const selectedId = choices[surface] ?? current?.chain_id ?? '';
        const selected = chains.find(chain => chain.id === selectedId);
        const problem = selected ? captionChainProblem(selected, models) : '';
        const changed = !!selected && selected.id !== current?.chain_id;
        const message = messages[surface];
        const unavailableSelection = selectedId && !selected;
        const rowBusy = busy || saving === surface;
        return <div key={surface} className="chain-assignment-row">
          <div className="chain-assignment-app">
            <h3>{name}</h3>
            <p>{detail}</p>
            <div className="chain-assignment-current">
              <span>Current: <strong>{busy && !loaded ? 'Loading…' : !loaded ? 'Unavailable' : currentChain?.name ?? (current ? 'Chain unavailable' : 'No chain assigned')}</strong></span>
              {currentChain && <button type="button" className="text-button" onClick={() => onEdit(currentChain)} disabled={busy || !!saving} aria-label={`Edit current chain for ${name}`}>Edit chain ↗</button>}
            </div>
          </div>
          <div className="chain-assignment-choice">
            <label htmlFor={`chain-assignment-${surface}`}>Prompt chain</label>
            <div className="chain-assignment-controls">
              <select id={`chain-assignment-${surface}`} value={selectedId} disabled={rowBusy || !loaded || !!loadError || !chains.length} aria-describedby={`chain-assignment-help-${surface}`} onChange={event => {
                setChoices(previous => ({ ...previous, [surface]: event.target.value }));
                setMessages(previous => ({ ...previous, [surface]: undefined }));
              }}>
                <option value="" disabled>{chains.length ? 'Choose a saved chain' : 'No saved chains'}</option>
                {unavailableSelection && <option value={selectedId} disabled>Selected chain is unavailable</option>}
                {chains.map(chain => {
                  const reason = captionChainProblem(chain, models);
                  const shortReason = reason.length > 90 ? `${reason.slice(0, 87)}…` : reason;
                  return <option key={chain.id} value={chain.id} disabled={!!reason} title={reason || undefined}>{chain.name} · {chain.id}{reason ? ` — ${shortReason}` : ''}</option>;
                })}
              </select>
              <button type="button" className="primary small" onClick={() => apply(surface)} disabled={busy || !!saving || !loaded || !!loadError || !changed || !!problem} aria-label={`Apply selected chain to ${name}`}>{saving === surface ? 'Applying…' : 'Apply chain'}</button>
            </div>
            {selected && <ChainId id={selected.id} />}
            <p id={`chain-assignment-help-${surface}`} className={`chain-assignment-help${problem ? ' chain-assignment-warning' : ''}`}>
              {busy ? 'Loading saved chains and model availability…' : problem || (changed ? 'Ready to apply. The current chain stays active until you apply.' : !chains.length ? 'Create a caption chain to connect this app.' : 'Choose an image-to-text caption chain with configured models.')}
            </p>
            <div aria-live="polite" aria-atomic="true">{message && <p className={`chain-assignment-message ${message.kind === 'error' ? 'error' : 'success'}`}>{message.text}</p>}</div>
          </div>
        </div>;
      })}
    </div>
  </section>;
}
