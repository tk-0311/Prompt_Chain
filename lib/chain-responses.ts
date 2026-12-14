import type { SupabaseClient } from '@supabase/supabase-js';
import type { ModelCatalog } from './models';
import type { CaptionPromptChain } from './prompt-chain';
import { ChainFailure } from './chain-diagnostics';
import type { StepCost } from './run-cost';

export type ChainResponseStep = {
  index: number; position: number; title: string;
  model: string | null; modelName: string | null; provider: string | null; includeImage: boolean;
  status: 'not_run' | 'completed' | 'failed'; response: string | null; durationMs: number | null;
  costAttempts?: (StepCost | null)[];
};
export type ResponseObserver = ((index: number, response: string, durationMs: number) => void) & {
  startCostAttempt?: (index: number) => ((cost: StepCost | null) => void) | undefined;
  reuseImageDescription?: (index: number) => void;
};

// Keep response content in its own admin-only history, outside aggregate telemetry
// and the result returned to community users.
export async function withChainResponseHistory<T>(
  client: Pick<SupabaseClient, 'rpc'>, catalog: ModelCatalog, chain: CaptionPromptChain,
  surface: 'admin_panel' | 'humor_project' | 'prompt_studio',
  execute: (capture: ResponseObserver, readCostAttempts: () => (StepCost | null)[][]) => Promise<T>,
): Promise<T> {
  chain = { ...chain, steps: chain.steps.filter(step => step.enabled !== false) };
  const startedAt = Date.now();
  const steps: ChainResponseStep[] = chain.steps.map((step, index) => {
    const model = catalog.models.find(item => item.id === step.model_id);
    return { index: index + 1, position: (step.position ?? index) + 1, title: step.title.slice(0, 100),
      model: model?.model_id ?? null, modelName: model?.name.slice(0, 100) ?? null,
      provider: model?.provider ?? null, includeImage: step.include_image,
      status: 'not_run', response: null, durationMs: null };
  });
  let status: 'completed' | 'failed' = 'completed';
  let failurePhase: string | null = null;
  const capture: ResponseObserver = (index, response, durationMs) => {
    const step = steps[index];
    if (!step) return;
    step.status = 'completed';
    step.response = response.slice(0, 100000);
    // Response-history RPC has its own established 120-second per-step bound.
    // Operations v4 records the full request duration separately.
    step.durationMs = Math.min(120000, Math.max(0, Math.round(durationMs)));
  };
  capture.startCostAttempt = index => {
    const step = steps[index];
    if (!step) return;
    const attempts = step.costAttempts ??= [];
    const attempt = attempts.push(null) - 1;
    return cost => { attempts[attempt] = cost; };
  };
  capture.reuseImageDescription = index => {
    const step = steps[index];
    if (step) step.costAttempts ??= [];
  };
  try {
    return await execute(capture, () => steps.map(step => step.costAttempts?.slice() ?? []));
  } catch (error) {
    status = 'failed';
    failurePhase = error instanceof ChainFailure ? error.context.phase : 'unknown';
    const step = error instanceof ChainFailure && error.context.stepIndex
      ? steps[error.context.stepIndex - 1] : undefined;
    if (step) {
      step.status = 'failed';
      step.durationMs ??= error instanceof ChainFailure && error.context.stepDurationMs !== undefined
        ? Math.min(120000, error.context.stepDurationMs) : null;
    }
    throw error;
  } finally {
    try {
      const record = {
        p_surface: surface, p_status: status, p_duration_ms: Math.min(600000, Math.max(0, Date.now() - startedAt)),
        p_steps: steps, p_failure_phase: failurePhase,
      };
      let { error } = await client.rpc('record_caption_chain_run', record).abortSignal(AbortSignal.timeout(5000));
      if (error?.code === '22023' && error.message === 'Invalid chain step response' && steps.some(step => step.costAttempts !== undefined)) {
        // The older RPC rejects added step keys before insertion.
        const legacySteps = steps.map(step => {
          const legacyStep = { ...step };
          delete legacyStep.costAttempts;
          return legacyStep;
        });
        ({ error } = await client.rpc('record_caption_chain_run', { ...record, p_steps: legacySteps }).abortSignal(AbortSignal.timeout(5000)));
      }
      if (error) console.warn('[chain-responses] Could not save response history:', error.code);
    } catch {
      console.warn('[chain-responses] Could not save response history.');
    }
  }
}
