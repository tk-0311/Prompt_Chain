import { appResponseSurfaceNames, type AppResponseSurface } from '@/lib/app-responses';
import type { AppResponseMetricAmount, AppResponseMetrics } from '@/lib/app-response-metrics';
import { formatUsd } from './run-cost-metrics';
import styles from './app-response-metrics.module.css';

const number = new Intl.NumberFormat('en-US');

function formatDuration(ms: number) {
  if (ms < 60_000) return `${(ms / 1000).toFixed(1)}s`;
  const seconds = Math.floor(ms / 1000);
  const hours = Math.floor(seconds / 3600);
  const minutes = Math.floor(seconds / 60) % 60;
  return hours ? `${hours}h ${minutes}m` : `${minutes}m ${seconds % 60}s`;
}

function MeasuredTotal({ amount, runs, format }: {
  amount: AppResponseMetricAmount;
  runs: number;
  format: (value: number) => string;
}) {
  if (amount.value === null) return 'Unavailable';
  return <>
    {format(amount.value)}
    {amount.completeRuns < runs && <small className={styles.partial}
      title={`Complete data for ${amount.completeRuns} of ${runs} runs`}>Partial</small>}
  </>;
}

export default function AppResponseMetricsView({ metrics, showApplications }: {
  metrics: AppResponseMetrics;
  showApplications: boolean;
}) {
  const totals = metrics.total;
  if (!totals.runCount) return <div className="empty">
    <h2>No runs match these filters.</h2>
    <p>Choose a longer date range or another application.</p>
  </div>;

  const failed = totals.runCount - totals.completedCount;
  const partial = totals.totalTokens.completeRuns < totals.runCount || totals.estimatedUsd.completeRuns < totals.runCount;
  return <div className={styles.dashboard}>
    <p className={styles.scope}>
      {number.format(totals.runCount)} {totals.runCount === 1 ? 'run' : 'runs'} · {number.format(totals.completedCount)} completed · {number.format(failed)} failed
    </p>
    <dl className={styles.summary} aria-label="Run metrics totals">
      <div className={styles.stat}>
        <dt>Total tokens</dt>
        <dd><MeasuredTotal amount={totals.totalTokens} runs={totals.runCount} format={number.format} /></dd>
        {totals.totalTokens.value !== null && <dd className={styles.detail}>
          {totals.inputTokens.value === null ? 'Input unavailable' : `${number.format(totals.inputTokens.value)} input`} ·{' '}
          {totals.outputTokens.value === null ? 'Output unavailable' : `${number.format(totals.outputTokens.value)} output`}
        </dd>}
      </div>
      <div className={styles.stat}>
        <dt>Estimated cost (USD)</dt>
        <dd><MeasuredTotal amount={totals.estimatedUsd} runs={totals.runCount} format={formatUsd} /></dd>
      </div>
      <div className={styles.stat}>
        <dt>Total run time</dt>
        <dd>{formatDuration(totals.durationMs)}</dd>
      </div>
      <div className={styles.stat}>
        <dt>Average run time</dt>
        <dd>{formatDuration(totals.durationMs / totals.runCount)}</dd>
      </div>
    </dl>
    <p className={styles.note}>
      Cost estimates use standard API list prices.{partial && ' Usage totals include recorded values where available.'}
    </p>
    {showApplications && <section className={styles.breakdown} aria-labelledby="app-metrics-breakdown">
      <h2 id="app-metrics-breakdown">By application</h2>
      <ul>
        {Object.entries(metrics.bySurface).filter(([, app]) => app.runCount > 0).map(([surface, app]) => <li key={surface}>
          <h3>{appResponseSurfaceNames[surface as AppResponseSurface]}</h3>
          <dl>
            <div><dt>Runs</dt><dd>{number.format(app.runCount)}</dd></div>
            <div><dt>Tokens</dt><dd><MeasuredTotal amount={app.totalTokens} runs={app.runCount} format={number.format} /></dd></div>
            <div><dt>Estimated cost</dt><dd><MeasuredTotal amount={app.estimatedUsd} runs={app.runCount} format={formatUsd} /></dd></div>
            <div><dt>Total time</dt><dd>{formatDuration(app.durationMs)}</dd></div>
            <div><dt>Avg. time</dt><dd>{formatDuration(app.durationMs / app.runCount)}</dd></div>
          </dl>
        </li>)}
      </ul>
    </section>}
  </div>;
}
