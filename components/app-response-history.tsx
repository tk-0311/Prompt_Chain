'use client';

import { useEffect, useRef, useState } from 'react';
import type { AppResponseRun, AppResponseSummary, AppResponseSurface } from '@/lib/app-responses';
import { CopyTextButton } from './run-card';

type Page = { runs: AppResponseSummary[]; hasMore: boolean };
const applicationNames = { prompt_studio: 'Prompt Studio', admin_panel: 'HP Admin Panel', humor_project: 'HumorProject Personal' };
const date = (value: string) => new Date(value).toLocaleString(undefined, { month: 'short', day: 'numeric', hour: 'numeric', minute: '2-digit' });
const seconds = (value: number) => `${(value / 1000).toFixed(1)}s`;
const message = (error: unknown) => error instanceof Error ? error.message : 'Could not load app responses.';

async function request<T>(path: string, signal?: AbortSignal): Promise<T> {
  const response = await fetch(path, { cache: 'no-store', signal });
  const body = await response.json();
  if (!response.ok) throw new Error(body.error || 'Could not load app responses.');
  return body as T;
}

function responsePage(surface: AppResponseSurface | '', offset: number, signal?: AbortSignal) {
  const params = new URLSearchParams({ offset: String(offset) });
  if (surface) params.set('surface', surface);
  return request<Page>(`/api/responses?${params}`, signal);
}

function AppResponseCard({ summary }: { summary: AppResponseSummary }) {
  const [expanded, setExpanded] = useState(false);
  const [run, setRun] = useState<AppResponseRun | null>(null);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState('');
  const controller = useRef<AbortController | null>(null);
  useEffect(() => () => controller.current?.abort(), []);

  async function load() {
    if (loading) return;
    const pending = new AbortController();
    controller.current = pending;
    setLoading(true);
    setError('');
    try {
      const data = await request<{ run: AppResponseRun }>(`/api/responses/${summary.id}`, pending.signal);
      if (!pending.signal.aborted) setRun(data.run);
    } catch (error) {
      if (!pending.signal.aborted) setError(message(error));
    } finally {
      if (!pending.signal.aborted) setLoading(false);
    }
  }

  function toggle() {
    const next = !expanded;
    setExpanded(next);
    if (next && !run && !loading) void load();
  }

  return <article className="run-card app-response-card">
    <header>
      <div><div className="run-heading"><h3>{applicationNames[summary.surface]}</h3><span className={`status ${summary.status}`}>{summary.status}</span></div><p className="meta">{date(summary.created_at)} · {summary.step_count} {summary.step_count === 1 ? 'step' : 'steps'} · {seconds(summary.duration_ms)}</p></div>
      <button className="secondary small" type="button" onClick={toggle} aria-expanded={expanded} aria-controls={`app-response-${summary.id}`}>{expanded ? 'Hide responses ↑' : 'View responses ↓'}</button>
    </header>
    {expanded && <div id={`app-response-${summary.id}`} className="app-response-detail" aria-busy={loading}>
      {loading && <p className="awaiting" role="status"><span className="spinner" />Loading recorded responses…</p>}
      {error && <div className="app-response-error"><p className="error" role="alert">{error}</p><button className="secondary small" type="button" onClick={load} disabled={loading}>Try again</button></div>}
      {run && <>
        <p className="response-history-note">Prompt snapshot was not recorded for this run.</p>
        {run.status === 'failed' && <p className="app-response-failure">This run failed{run.failure_phase ? ` during ${run.failure_phase.replace(/_/g, ' ')}` : ''}. Completed step responses are shown below.</p>}
        {run.steps.length ? <div className="response-steps" aria-label="Recorded app step responses">
          {run.steps.map(step => <section className="response-step" key={step.index} aria-labelledby={`app-step-${run.id}-${step.index}`}>
            <header className="response-step-heading"><span className="trace-number">{step.index}</span><div><h4 id={`app-step-${run.id}-${step.index}`}>{step.title}</h4><p className="response-step-meta">{step.modelName ?? step.model ?? 'Model not recorded'}{step.provider && <> · {step.provider}</>} · {step.includeImage ? 'Image + text input' : 'Text input'} · Text output{step.position !== step.index && <> · Saved position {step.position}</>}</p></div><span className={`status ${step.status === 'not_run' ? 'pending' : step.status}`}>{step.status === 'not_run' ? 'Not run' : step.status}{step.durationMs !== null ? ` · ${seconds(step.durationMs)}` : ''}</span></header>
            {step.response !== null ? <div className="response-step-body"><div className="response-section-heading"><span className="section-label">RECORDED TEXT RESPONSE</span>{step.response && <CopyTextButton text={step.response} label={`app response from step ${step.index}`} />}</div>{step.response ? <div className="output-text">{step.response}</div> : <p className="response-empty">The recorded response is empty.</p>}</div> : <p className={`response-step-empty${step.status === 'failed' ? ' response-step-failed' : ''}`}>{step.status === 'failed' ? 'This step failed. No text response was recorded.' : step.status === 'not_run' ? 'This step did not run.' : 'No text response was recorded for this completed step.'}</p>}
          </section>)}
        </div> : <p className="awaiting">No per-step responses were recorded for this run.</p>}
      </>}
    </div>}
  </article>;
}

export default function AppResponseHistory() {
  const [surface, setSurface] = useState<AppResponseSurface | ''>('');
  const [runs, setRuns] = useState<AppResponseSummary[]>([]);
  const [hasMore, setHasMore] = useState(false);
  const [offset, setOffset] = useState(0);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState('');
  const [refreshVersion, setRefreshVersion] = useState(0);
  const appendController = useRef<AbortController | null>(null);

  useEffect(() => {
    const controller = new AbortController();
    responsePage(surface, 0, controller.signal).then(data => {
      if (controller.signal.aborted) return;
      setRuns(data.runs);
      setHasMore(data.hasMore);
      setOffset(data.runs.length);
    }).catch(error => {
      if (!controller.signal.aborted) setError(message(error));
    }).finally(() => {
      if (!controller.signal.aborted) setLoading(false);
    });
    return () => { controller.abort(); appendController.current?.abort(); };
  }, [surface, refreshVersion]);

  function reset(nextSurface: AppResponseSurface | '' = surface) {
    setRuns([]);
    setHasMore(false);
    setOffset(0);
    setError('');
    setLoading(true);
    if (surface === nextSurface) setRefreshVersion(value => value + 1);
    else setSurface(nextSurface);
  }

  async function more() {
    if (loading || !hasMore) return;
    const controller = new AbortController();
    appendController.current = controller;
    setLoading(true);
    setError('');
    try {
      const data = await responsePage(surface, offset, controller.signal);
      if (controller.signal.aborted) return;
      setRuns(previous => [...previous, ...data.runs.filter(run => !previous.some(item => item.id === run.id))]);
      setHasMore(data.hasMore);
      setOffset(value => value + data.runs.length);
    } catch (error) {
      if (!controller.signal.aborted) setError(message(error));
    } finally {
      if (!controller.signal.aborted) setLoading(false);
    }
  }

  return <section className="app-response-history" aria-label="Application response history">
    <div className="app-response-toolbar">
      <div><h2>App responses</h2><p>Recorded caption-chain responses from all three platforms. Open a run to see every step.</p></div>
      <div className="app-response-filters"><label htmlFor="response-app-filter">Application<select id="response-app-filter" value={surface} disabled={loading} onChange={event => reset(event.target.value as AppResponseSurface | '')}><option value="">All sources</option><option value="admin_panel">HP Admin Panel</option><option value="humor_project">HumorProject Personal</option><option value="prompt_studio">Prompt Studio</option></select></label><button className="secondary small" type="button" disabled={loading} onClick={() => reset()}>{loading && !runs.length ? 'Loading…' : '↻ Refresh'}</button></div>
    </div>
    {error && <p className="error app-response-list-error" role="alert">{error} {runs.length ? 'Try loading more again or refresh the history.' : 'Use Refresh to try again.'}</p>}
    {loading && !runs.length ? <p className="awaiting" role="status"><span className="spinner" />Loading app response history…</p> : runs.length ? <div>{runs.map(run => <AppResponseCard key={run.id} summary={run} />)}</div> : !error && <div className="empty"><span className="empty-icon" aria-hidden="true">⌘</span><h3>No recorded app responses yet.</h3><p>New caption requests from {surface ? applicationNames[surface] : 'either connected app'} will appear here when response history is saved.</p></div>}
    {hasMore && <button className="secondary load-more" type="button" onClick={more} disabled={loading}>{loading ? 'Loading…' : 'Load more app runs ↓'}</button>}
  </section>;
}
