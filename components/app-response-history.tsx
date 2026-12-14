'use client';

import { useEffect, useRef, useState, type KeyboardEvent } from 'react';
import { appResponseSurfaceNames as applicationNames, type AppResponseRun, type AppResponseSummary, type AppResponseSurface } from '@/lib/app-responses';
import {
  appResponseMetricRanges, defaultAppResponseMetricRange, type AppResponseMetricRange, type AppResponseMetrics,
} from '@/lib/app-response-metrics';
import { PROVIDERS, type AiProvider } from '@/lib/models';
import { CopyTextButton, RunResult } from './run-card';
import { RunCostMetrics } from './run-cost-metrics';
import costStyles from './run-cost-metrics.module.css';
import AppResponseMetricsView from './app-response-metrics';

type Page = { runs: AppResponseSummary[]; hasMore: boolean };
const views = { responses: 'Responses', metrics: 'Metrics' } as const;
type View = keyof typeof views;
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

function AppResponseStep({ step, runId }: { step: AppResponseRun['steps'][number]; runId: string }) {
  const heading = `app-step-${runId}-${step.index}`;
  const provider = step.provider && (PROVIDERS[step.provider as AiProvider] ?? step.provider);
  const model = step.modelName ?? step.model ?? 'Model unavailable';
  const attempts = step.costAttempts;
  const skipped = step.status === 'not_run';

  return <section className="response-step" aria-labelledby={heading}>
    <header className="response-step-heading">
      <span className="trace-number">{step.index}</span>
      <div>
        <h5 id={heading}>{step.title}</h5>
        <p className="response-step-meta">
          {model}{step.modelName && step.model && step.modelName !== step.model && <> <code>{step.model}</code></>}
          {provider && <> · {provider}</>}
          <span> · {step.includeImage ? 'Image + text configured' : 'Text input'} · Text output</span>
          {step.position !== step.index && <> · Saved position {step.position}</>}
        </p>
      </div>
      <span className={`status ${skipped ? 'pending' : step.status}`}>
        {skipped ? 'Not run' : step.status}{step.durationMs !== null ? ` · ${seconds(step.durationMs)}` : ''}
      </span>
    </header>
    {attempts && !skipped && <div className={costStyles.stepCost}>
      {attempts.length ? <>
        <RunCostMetrics attempts={attempts} />
        {attempts.length > 1 && <p>{attempts.length} provider requests</p>}
      </> : <p>Reused a saved image description.</p>}
    </div>}
    {step.response !== null ? <div className="response-step-body">
      <div className="response-section-heading">
        <span className="section-label">{step.status === 'failed' ? 'RESPONSE BEFORE FAILURE' : 'TEXT RESPONSE'}</span>
        {step.response && <CopyTextButton text={step.response} label={`response from step ${step.index}`} />}
      </div>
      {step.response ? <div className="output-text">{step.response}</div> : <p className="response-empty">The recorded response is empty.</p>}
    </div> : <p className={`response-step-empty${step.status === 'failed' ? ' response-step-failed' : ''}`}>
      {skipped ? 'This step did not run.' : step.status === 'failed' ? 'The step failed before producing a recorded response.' : 'Response text is unavailable.'}
    </p>}
  </section>;
}

function AppResponseDetail({ run }: { run: AppResponseRun }) {
  const steps = [...run.steps].sort((left, right) => left.index - right.index);
  const completed = steps.filter(step => step.status === 'completed');
  const latest = completed.findLast(step => step.response !== null);
  const failedStep = steps.find(step => step.status === 'failed');
  const attempts = steps.flatMap(step => step.costAttempts ?? []);
  const missingUsage = steps.some(step => step.status !== 'not_run' && step.costAttempts === undefined);

  return <>
    {attempts.length ? <section className={costStyles.runCost} aria-label="Run cost">
      <h4>Run cost</h4>
      <RunCostMetrics attempts={attempts} partial={missingUsage} />
      <p>Estimates use standard API list prices.</p>
    </section> : <p className="response-cost-note"><strong>Run cost</strong><span>Usage was not recorded for this run.</span></p>}
    {run.status === 'failed' && <p className="app-response-failure">
      <strong>{failedStep ? `Step ${failedStep.index} failed` : 'Run failed'}</strong>
      {failedStep && <> · {failedStep.title}</>}
      {run.failure_phase && <> · {run.failure_phase.replace(/_/g, ' ')}</>}
    </p>}
    {latest ? <RunResult final={run.status === 'completed' && latest === steps.at(-1)} stepNumber={latest.index} title={latest.title} text={latest.response}>
      {!latest.response && <p className="response-empty">The recorded response is empty.</p>}
    </RunResult> : <p className="awaiting">No completed step responses are available for this run.</p>}
    <section className="response-steps" aria-label="Responses from each step">
      <div className="response-steps-heading"><h4>Step responses</h4><span>{completed.length}/{run.step_count} completed</span></div>
      {steps.length ? steps.map(step => <AppResponseStep key={step.index} step={step} runId={run.id} />)
        : <p className="awaiting">No step details were saved for this run.</p>}
    </section>
  </>;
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

  const heading = `app-response-heading-${summary.id}`;
  const detail = `app-response-${summary.id}`;

  return <article className="run-card app-response-card" aria-labelledby={heading}>
    <header>
      <div>
        <div className="run-heading"><h3 id={heading}>{applicationNames[summary.surface]}</h3><span className={`status ${summary.status}`}>{summary.status}</span></div>
        <p className="meta"><time dateTime={summary.created_at}>{date(summary.created_at)}</time> · {summary.step_count} {summary.step_count === 1 ? 'step' : 'steps'} · {seconds(summary.duration_ms)}</p>
      </div>
      <button className="secondary small" type="button" onClick={toggle} aria-expanded={expanded} aria-controls={detail}>{expanded ? 'Hide responses ↑' : 'View responses ↓'}</button>
    </header>
    <div id={detail} className="app-response-detail" hidden={!expanded} aria-busy={loading}>
      {expanded && <>
        {loading && <p className="awaiting" role="status"><span className="spinner" />Loading recorded responses…</p>}
        {error && <div className="app-response-error"><p className="error" role="alert">{error}</p><button className="secondary small" type="button" onClick={load} disabled={loading}>Try again</button></div>}
        {run && <AppResponseDetail run={run} />}
      </>}
    </div>
  </article>;
}

function AppResponseList({ surface }: { surface: AppResponseSurface | '' }) {
  const [runs, setRuns] = useState<AppResponseSummary[]>([]);
  const [hasMore, setHasMore] = useState(false);
  const [offset, setOffset] = useState(0);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState('');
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
  }, [surface]);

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

  return <>
    {error && <p className="error app-response-list-error" role="alert">{error} {runs.length ? 'Try loading more again or refresh the history.' : 'Use Refresh to try again.'}</p>}
    {loading && !runs.length ? <p className="awaiting" role="status"><span className="spinner" />Loading prompt responses…</p> : runs.length ? <div>{runs.map(run => <AppResponseCard key={run.id} summary={run} />)}</div> : !error && <div className="empty"><span className="empty-icon" aria-hidden="true">⌘</span><h2>No prompt responses yet.</h2><p>New app runs{surface ? ` from ${applicationNames[surface]}` : ''} will appear here.</p></div>}
    {hasMore && <button className="secondary load-more" type="button" onClick={more} disabled={loading}>{loading ? 'Loading…' : 'Load more app runs ↓'}</button>}
  </>;
}

function AppResponseMetricsPanel({ surface, range }: { surface: AppResponseSurface | ''; range: AppResponseMetricRange }) {
  const [metrics, setMetrics] = useState<AppResponseMetrics | null>(null);
  const [error, setError] = useState('');
  useEffect(() => {
    const controller = new AbortController();
    const params = new URLSearchParams({ range });
    if (surface) params.set('surface', surface);
    request<{ metrics: AppResponseMetrics }>(`/api/responses/metrics?${params}`, controller.signal)
      .then(data => { if (!controller.signal.aborted) setMetrics(data.metrics); })
      .catch(error => { if (!controller.signal.aborted) setError(message(error)); });
    return () => controller.abort();
  }, [surface, range]);

  if (error) return <p className="error" role="alert">{error} Use Refresh to try again.</p>;
  if (!metrics) return <p className="awaiting" role="status"><span className="spinner" />Loading run metrics…</p>;
  return <AppResponseMetricsView metrics={metrics} showApplications={surface === ''} />;
}

export default function AppResponseHistory() {
  const [view, setView] = useState<View>('responses');
  const [surface, setSurface] = useState<AppResponseSurface | ''>('');
  const [range, setRange] = useState<AppResponseMetricRange>(defaultAppResponseMetricRange);
  const [refreshVersion, setRefreshVersion] = useState(0);
  const dataKey = `${surface}:${refreshVersion}`;

  function onTabKeyDown(event: KeyboardEvent<HTMLDivElement>) {
    let next: View;
    if (event.key === 'ArrowLeft' || event.key === 'ArrowRight') next = view === 'responses' ? 'metrics' : 'responses';
    else if (event.key === 'Home') next = 'responses';
    else if (event.key === 'End') next = 'metrics';
    else return;
    event.preventDefault();
    setView(next);
    event.currentTarget.querySelector<HTMLButtonElement>(`#prompt-response-${next}-tab`)?.focus();
  }

  return <section className="app-response-history" aria-labelledby="prompt-responses-heading">
    <div className="page-heading app-response-toolbar">
      <h1 id="prompt-responses-heading">Prompt responses<span className="heading-dot">.</span></h1>
      <div className="app-response-filters">
        <label htmlFor="response-app-filter">Application
          <select id="response-app-filter" value={surface} onChange={event => setSurface(event.target.value as AppResponseSurface | '')}>
            <option value="">All sources</option>
            {Object.entries(applicationNames).map(([value, label]) => <option key={value} value={value}>{label}</option>)}
          </select>
        </label>
        {view === 'metrics' && <label htmlFor="response-range-filter">Date range
          <select id="response-range-filter" value={range} onChange={event => setRange(event.target.value as AppResponseMetricRange)}>
            {Object.entries(appResponseMetricRanges).map(([value, option]) => <option key={value} value={value}>{option.label}</option>)}
          </select>
        </label>}
        <button className="secondary small" type="button" onClick={() => setRefreshVersion(version => version + 1)}>↻ Refresh</button>
      </div>
    </div>
    <div className="tabs app-response-tabs" role="tablist" aria-label="Prompt response views" onKeyDown={onTabKeyDown}>
      {(Object.keys(views) as View[]).map(tab => <button key={tab} type="button" role="tab"
        id={`prompt-response-${tab}-tab`} aria-controls={`prompt-response-${tab}-panel`}
        aria-selected={view === tab} tabIndex={view === tab ? 0 : -1} onClick={() => setView(tab)}>
        {views[tab]}
      </button>)}
    </div>
    <div id="prompt-response-responses-panel" role="tabpanel" aria-labelledby="prompt-response-responses-tab" hidden={view !== 'responses'}>
      {view === 'responses' && <AppResponseList key={dataKey} surface={surface} />}
    </div>
    <div id="prompt-response-metrics-panel" role="tabpanel" aria-labelledby="prompt-response-metrics-tab" hidden={view !== 'metrics'} tabIndex={0}>
      {view === 'metrics' && <AppResponseMetricsPanel key={`${dataKey}:${range}`} surface={surface} range={range} />}
    </div>
  </section>;
}
