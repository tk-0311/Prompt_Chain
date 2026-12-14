import type { StepCost } from './run-cost';

export type RecordedMetric = { value: number | null; reports: number };

function sumMetric(attempts: (StepCost | null)[], field: keyof StepCost): RecordedMetric {
  let total = 0;
  let reports = 0;
  for (const cost of attempts) {
    const value = cost?.[field];
    if (typeof value !== 'number' || !Number.isFinite(value) || value < 0) continue;
    total += value;
    reports++;
  }
  return { value: reports ? total : null, reports };
}

export function summarizeRunCosts(attempts: (StepCost | null)[]) {
  return {
    attemptCount: attempts.length,
    estimatedUsd: sumMetric(attempts, 'estimatedCostUsd'),
    inputTokens: sumMetric(attempts, 'inputTokens'),
    cachedInputTokens: sumMetric(attempts, 'cachedInputTokens'),
    outputTokens: sumMetric(attempts, 'outputTokens'),
    reasoningTokens: sumMetric(attempts, 'reasoningTokens'),
  };
}
