import { uuidPattern } from './domain';
import type { ChainResponseStep } from './chain-responses';

export const appResponseSurfaceNames = {
  admin_panel: 'HP Admin Panel',
  humor_project: 'HumorProject Personal',
  prompt_studio: 'Prompt Studio',
} as const;
export type AppResponseSurface = keyof typeof appResponseSurfaceNames;
export type AppResponseSummary = {
  id: string;
  surface: AppResponseSurface;
  status: 'completed' | 'failed';
  step_count: number;
  duration_ms: number;
  failure_phase: string | null;
  created_at: string;
};
export type AppResponseRun = AppResponseSummary & { steps: ChainResponseStep[] };
export const APP_RESPONSE_PAGE_SIZE = 10;
export const appResponseSummarySelect = 'id,surface,status,step_count,duration_ms,failure_phase,created_at';

export function isAppResponseSurface(value: string): value is AppResponseSurface {
  return Object.hasOwn(appResponseSurfaceNames, value);
}

export function parseAppResponseQuery(params: URLSearchParams): { offset: number; surface?: AppResponseSurface } {
  for (const field of params.keys()) {
    if (!['offset', 'surface', 'chain'].includes(field) || params.getAll(field).length !== 1) {
      throw new Error('Invalid response history filters.');
    }
  }
  const offsetText = params.get('offset') ?? '0';
  const offset = Number(offsetText);
  if (!/^(0|[1-9][0-9]*)$/.test(offsetText) || !Number.isSafeInteger(offset) || offset > 100000) {
    throw new Error('Invalid response history page.');
  }
  const surface = params.get('surface');
  if (surface !== null && !isAppResponseSurface(surface)) {
    throw new Error('Choose a valid application filter, or omit it.');
  }
  if (params.has('chain')) {
    if (!uuidPattern.test(params.get('chain') ?? '')) throw new Error('Invalid chain.');
    // Existing app response snapshots record the surface, not a chain ID.
    // A current assignment cannot identify which chain produced an older run.
    throw new Error('App response history can be filtered by application only. Saved app runs do not record a chain ID.');
  }
  return { offset, ...(surface === null ? {} : { surface }) };
}

export function parseAppResponseId(value: unknown): string {
  if (typeof value !== 'string' || !uuidPattern.test(value)) throw new Error('Invalid response history ID.');
  return value;
}
