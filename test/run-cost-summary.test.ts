import assert from 'node:assert/strict';
import { test } from 'node:test';
import { mergeCostAttempts, readCostAttempts } from '../components/run-cost-data';
import { summarizeRunCosts } from '../lib/run-cost-summary';
import type { StepCost } from '../lib/run-cost';

const measured: StepCost = {
  inputTokens: 100,
  cachedInputTokens: 0,
  outputTokens: 20,
  reasoningTokens: null,
  estimatedCostUsd: 0.0001,
};

test('run costs count each attempt once while preserving retries at the same position', () => {
  const cached = readCostAttempts(JSON.stringify([
    { id: 'failed-attempt', position: 0, cost: measured },
    { id: 'saved-attempt', position: 0, cost: null },
  ]));
  const merged = mergeCostAttempts(cached, [{ id: 'saved-attempt', position: 0, cost: measured }]);

  assert.deepEqual(merged.map(attempt => attempt.id), ['failed-attempt', 'saved-attempt']);
  const totals = summarizeRunCosts(merged.map(attempt => attempt.cost));
  assert.deepEqual(totals.estimatedUsd, { value: 0.0002, reports: 2 });
  assert.deepEqual(totals.inputTokens, { value: 200, reports: 2 });
});

test('run cost subtotals keep unreported usage and unknown prices distinct from zero', () => {
  const totals = summarizeRunCosts([measured, null, { ...measured, estimatedCostUsd: null, outputTokens: null }]);

  assert.equal(totals.attemptCount, 3);
  assert.deepEqual(totals.estimatedUsd, { value: 0.0001, reports: 1 });
  assert.deepEqual(totals.inputTokens, { value: 200, reports: 2 });
  assert.deepEqual(totals.cachedInputTokens, { value: 0, reports: 2 });
  assert.deepEqual(totals.outputTokens, { value: 20, reports: 1 });
  assert.deepEqual(totals.reasoningTokens, { value: null, reports: 0 });
});
