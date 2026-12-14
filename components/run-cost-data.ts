import type { CostAttempt } from '@/lib/run-cost';

const cachePrefix = 'prompt-studio.run-cost.v1.';
const cacheEvent = 'prompt-studio:run-cost';
const memory = new Map<string, string>();

export const emptyRunCostSnapshot = () => '[]';

export function readRunCostSnapshot(runId: string): string {
  const cached = memory.get(runId);
  if (cached !== undefined) return cached;
  try {
    return window.sessionStorage.getItem(cachePrefix + runId) ?? emptyRunCostSnapshot();
  } catch {
    return emptyRunCostSnapshot();
  }
}

export function subscribeToRunCosts(callback: () => void) {
  window.addEventListener(cacheEvent, callback);
  return () => window.removeEventListener(cacheEvent, callback);
}

export function readCostAttempts(snapshot: string): CostAttempt[] {
  try {
    const saved: unknown = JSON.parse(snapshot);
    if (!Array.isArray(saved)) return [];
    return saved.filter((attempt): attempt is CostAttempt => {
      if (typeof attempt !== 'object' || attempt === null) return false;
      const { id, position, cost } = attempt as Partial<CostAttempt>;
      return typeof id === 'string' && typeof position === 'number' && Number.isInteger(position)
        && position >= 0 && position < 20 && (cost === null || typeof cost === 'object');
    });
  } catch {
    return [];
  }
}

export function mergeCostAttempts(cached: CostAttempt[], saved: CostAttempt[] = []): CostAttempt[] {
  const attempts = new Map<string, CostAttempt>();
  for (const attempt of [...cached, ...saved]) attempts.set(attempt.id, attempt);
  return [...attempts.values()];
}

export function rememberCostAttempt(runId: string, attempt: CostAttempt) {
  const attempts = mergeCostAttempts(readCostAttempts(readRunCostSnapshot(runId)), [attempt]);
  const snapshot = JSON.stringify(attempts);
  memory.set(runId, snapshot);
  try {
    window.sessionStorage.setItem(cachePrefix + runId, snapshot);
  } catch {
    // Keep current run metrics visible when browser storage is unavailable.
  }
  window.dispatchEvent(new Event(cacheEvent));
}

export function forgetRunCostAttempts(runId: string) {
  memory.delete(runId);
  try {
    window.sessionStorage.removeItem(cachePrefix + runId);
  } catch {
    // Browser storage may be unavailable.
  }
  window.dispatchEvent(new Event(cacheEvent));
}

