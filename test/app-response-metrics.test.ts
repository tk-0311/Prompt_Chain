import assert from 'node:assert/strict';
import { test } from 'node:test';
import { addAppResponseMetricRow, emptyAppResponseMetrics, parseAppResponseMetricsQuery, type AppResponseMetricRow } from '../lib/app-response-metrics';
import type { StepCost } from '../lib/run-cost';

const base: AppResponseMetricRow = {
  id: 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa',
  created_at: '2026-12-13T01:00:00Z',
  surface: 'humor_project',
  status: 'completed',
  duration_ms: 600,
  step_count: 2,
  status_0: 'completed',
  status_1: 'completed',
};
const cost: StepCost = { inputTokens: 100, cachedInputTokens: 40, outputTokens: 20, reasoningTokens: 5, estimatedCostUsd: 0.00025 };

test('metrics distinguish partial usage, unknown prices and steps with no provider call', () => {
  const metrics = emptyAppResponseMetrics();
  addAppResponseMetricRow(metrics, { ...base, cost_0: [], cost_1: [cost, cost] });
  addAppResponseMetricRow(metrics, {
    ...base, duration_ms: 1400, status: 'failed', status_0: 'failed', status_1: 'not_run',
    cost_0: [null, { ...cost, estimatedCostUsd: null, outputTokens: null }],
  });
  addAppResponseMetricRow(metrics, { ...base, surface: 'admin_panel' });

  assert.deepEqual(metrics.total, {
    runCount: 3, completedCount: 2, durationMs: 2600,
    inputTokens: { value: 300, completeRuns: 1 },
    outputTokens: { value: 40, completeRuns: 1 },
    totalTokens: { value: 340, completeRuns: 1 },
    estimatedUsd: { value: 0.0005, completeRuns: 1 },
  });
  assert.deepEqual(metrics.bySurface.humor_project.totalTokens, { value: 340, completeRuns: 1 });
  assert.deepEqual(metrics.bySurface.admin_panel.estimatedUsd, { value: null, completeRuns: 0 });
  assert.equal(metrics.bySurface.admin_panel.durationMs, 600);
});

test('unmeasured history keeps duration whereas explicitly skipped calls count as zero usage', () => {
  const metrics = emptyAppResponseMetrics();
  addAppResponseMetricRow(metrics, base);
  assert.equal(metrics.total.durationMs, 600);
  assert.deepEqual(metrics.total.totalTokens, { value: null, completeRuns: 0 });
  assert.deepEqual(metrics.total.estimatedUsd, { value: null, completeRuns: 0 });
  addAppResponseMetricRow(metrics, { ...base, surface: 'prompt_studio', cost_0: [], cost_1: [] });
  assert.deepEqual(metrics.total.totalTokens, { value: 0, completeRuns: 1 });
  assert.deepEqual(metrics.total.estimatedUsd, { value: 0, completeRuns: 1 });
});

test('metrics accept only supported date ranges and applications', () => {
  const parse = (query: string) => parseAppResponseMetricsQuery(new URLSearchParams(query));
  assert.deepEqual(parse(''), { range: '30d', surface: null });
  assert.deepEqual(parse('range=all&surface=humor_project'), { range: 'all', surface: 'humor_project' });
  for (const query of ['range=', 'range=90d', 'surface=', 'surface=constructor', 'range=all&range=7d', 'offset=1']) {
    assert.throws(() => parse(query));
  }
});
