import type { StepCost } from '@/lib/run-cost';
import { summarizeRunCosts } from '@/lib/run-cost-summary';
import styles from './run-cost-metrics.module.css';

const tokens = new Intl.NumberFormat('en-US');
const cost = new Intl.NumberFormat('en-US', {
  style: 'currency',
  currency: 'USD',
  minimumFractionDigits: 2,
  maximumFractionDigits: 6,
});

export function formatUsd(value: number) {
  return value > 0 && value < 0.000001 ? '<$0.000001' : cost.format(value);
}

export function RunCostMetrics({ attempts, partial = false }: { attempts: (StepCost | null)[]; partial?: boolean }) {
  const summary = summarizeRunCosts(attempts);
  const metrics = [
    { label: 'Estimated cost (USD)', metric: summary.estimatedUsd, format: formatUsd },
    { label: 'Input tokens', metric: summary.inputTokens, format: tokens.format },
    { label: 'Output tokens', metric: summary.outputTokens, format: tokens.format },
    { label: 'Cached input tokens', metric: summary.cachedInputTokens, format: tokens.format, optional: true },
    { label: 'Reasoning tokens', metric: summary.reasoningTokens, format: tokens.format, optional: true },
  ];
  return <dl className={styles.metrics}>
    {metrics.map(({ label, metric, format, optional }) => {
      if (optional && metric.value === null) return null;
      const incomplete = metric.value !== null && (partial || metric.reports < summary.attemptCount);
      return <div key={label} className={styles.metric}>
        <dt>{label}</dt>
        <dd>{metric.value === null ? 'Unavailable' : format(metric.value)}{incomplete && <small>Partial</small>}</dd>
      </div>;
    })}
  </dl>;
}
