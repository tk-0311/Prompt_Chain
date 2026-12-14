import { isAppResponseSurface, type AppResponseSummary, type AppResponseSurface } from './app-responses';
import type { StepCost } from './run-cost';
import { summarizeRunCosts } from './run-cost-summary';

export const appResponseMetricRanges = {
  '7d': { label: 'Last 7 days', days: 7 },
  '30d': { label: 'Last 30 days', days: 30 },
  all: { label: 'All time', days: null },
} as const;
export type AppResponseMetricRange = keyof typeof appResponseMetricRanges;
export const defaultAppResponseMetricRange: AppResponseMetricRange = '30d';

export function parseAppResponseMetricsQuery(params: URLSearchParams): { range: AppResponseMetricRange; surface: AppResponseSurface | null } {
  for (const field of params.keys()) {
    if (!['range', 'surface'].includes(field) || params.getAll(field).length !== 1) {
      throw new Error('Invalid metrics filters.');
    }
  }
  const range = params.get('range') ?? defaultAppResponseMetricRange;
  if (range !== '7d' && range !== '30d' && range !== 'all') throw new Error('Choose a valid metrics date range.');
  const surface = params.get('surface');
  if (surface !== null && !isAppResponseSurface(surface)) throw new Error('Choose a valid application filter.');
  return { range, surface };
}

export type AppResponseMetricAmount = { value: number | null; completeRuns: number };
export type AppResponseMetricTotals = {
  runCount: number;
  completedCount: number;
  durationMs: number;
  totalTokens: AppResponseMetricAmount;
  inputTokens: AppResponseMetricAmount;
  outputTokens: AppResponseMetricAmount;
  estimatedUsd: AppResponseMetricAmount;
};
export type AppResponseMetrics = {
  total: AppResponseMetricTotals;
  bySurface: Record<AppResponseSurface, AppResponseMetricTotals>;
};

type StepStatus = 'completed' | 'failed' | 'not_run';
export type AppResponseMetricRow = Pick<AppResponseSummary, 'id' | 'created_at' | 'surface' | 'status' | 'duration_ms' | 'step_count'>
  & Partial<Record<`status_${number}`, StepStatus | null>>
  & Partial<Record<`cost_${number}`, (StepCost | null)[] | null>>;

// The history contract allows up to 20 step snapshots. Project only status and usage.
export const appResponseMetricsSelect = [
  'id', 'created_at', 'surface', 'status', 'duration_ms', 'step_count',
  ...Array.from({ length: 20 }, (_, index) => [
    `status_${index}:steps->${index}->>status`,
    `cost_${index}:steps->${index}->costAttempts`,
  ]).flat(),
].join(',');

function emptyTotals(): AppResponseMetricTotals {
  const amount = () => ({ value: null, completeRuns: 0 });
  return {
    runCount: 0,
    completedCount: 0,
    durationMs: 0,
    totalTokens: amount(),
    inputTokens: amount(),
    outputTokens: amount(),
    estimatedUsd: amount(),
  };
}

export function emptyAppResponseMetrics(): AppResponseMetrics {
  return {
    total: emptyTotals(),
    bySurface: {
      admin_panel: emptyTotals(),
      humor_project: emptyTotals(),
      prompt_studio: emptyTotals(),
    },
  };
}

function addAmount(amount: AppResponseMetricAmount, value: number | null, complete: boolean) {
  if (value !== null) amount.value = (amount.value ?? 0) + value;
  if (complete) amount.completeRuns++;
}

export function addAppResponseMetricRow(metrics: AppResponseMetrics, run: AppResponseMetricRow) {
  const attempts: (StepCost | null)[] = [];
  for (let index = 0; index < run.step_count; index++) {
    if (run[`status_${index}`] === 'not_run') continue;
    const recorded = run[`cost_${index}`];
    if (Array.isArray(recorded)) attempts.push(...recorded);
    else attempts.push(null);
  }

  const { attemptCount, inputTokens, outputTokens, estimatedUsd } = summarizeRunCosts(attempts);
  const inputComplete = inputTokens.reports === attemptCount;
  const outputComplete = outputTokens.reports === attemptCount;
  const costComplete = estimatedUsd.reports === attemptCount;
  const input = attemptCount ? inputTokens.value : 0;
  const output = attemptCount ? outputTokens.value : 0;
  const tokens = input === null && output === null ? null : (input ?? 0) + (output ?? 0);

  for (const totals of [metrics.total, metrics.bySurface[run.surface]]) {
    totals.runCount++;
    if (run.status === 'completed') totals.completedCount++;
    totals.durationMs += run.duration_ms;
    addAmount(totals.totalTokens, tokens, inputComplete && outputComplete);
    addAmount(totals.inputTokens, input, inputComplete);
    addAmount(totals.outputTokens, output, outputComplete);
    addAmount(totals.estimatedUsd, attemptCount ? estimatedUsd.value : 0, costComplete);
  }
}
