import { AsyncLocalStorage } from 'node:async_hooks';
import type { SupabaseClient } from '@supabase/supabase-js';
import { safeTelemetryContext, writeTelemetry, type TelemetryActivity, type TelemetryMethod } from './telemetry-writer';
import { ProviderError as StudioProviderError } from './ai-provider';
import { ProviderError as CaptionProviderError } from './caption-provider';

type RequestMetric = {
  route: string; method: TelemetryMethod; activity: TelemetryActivity; client?: Pick<SupabaseClient, 'rpc'>;
  success?: boolean; errorCategory?: string; providerStatus?: number; model?: string; chainContext?: Record<string, unknown> | null;
};
const requests = new AsyncLocalStorage<RequestMetric>();
const object = (value: unknown): Record<string, unknown> => value && typeof value === 'object' && !Array.isArray(value) ? value as Record<string, unknown> : {};

/** Attach only an already authenticated client. Anonymous requests are outside this database metric. */
export function attachTelemetryClient(client: Pick<SupabaseClient, 'rpc'>) {
  const metric = requests.getStore();
  if (metric) metric.client = client;
}

export function observeTelemetryError(error: unknown) {
  const metric = requests.getStore();
  if (!metric) return;
  const input = object(error);
  metric.success = false;
  metric.errorCategory ??= typeof input.errorCategory === 'string' ? input.errorCategory.slice(0, 80) : statusCategory(typeof input.status === 'number' ? input.status : 500);
  const context = safeTelemetryContext({ ...object(input.context), surface: 'prompt_studio' }, false);
  if (context) metric.chainContext = context;
  if (typeof input.model === 'string') metric.model = input.model.slice(0, 100);
  if ((context || error instanceof StudioProviderError || error instanceof CaptionProviderError)
    && typeof input.status === 'number' && input.status >= 100 && input.status <= 599) metric.providerStatus = input.status;
}

export function observeTelemetryModel(model: string) {
  const metric = requests.getStore();
  if (metric) metric.model = model.slice(0, 100);
}

/** Read only fixed metadata fields from the response being produced; no response body is retained. */
export function observeTelemetryJson(value: unknown) {
  const metric = requests.getStore();
  if (!metric) return;
  const body = object(value), result = object(body.result), draft = object(result.draft), run = object(body.run);
  const model = body.model ?? draft.model;
  if (typeof model === 'string') metric.model = model.slice(0, 100);
  if (typeof body.provider_status === 'number') metric.providerStatus = body.provider_status;
  if (body.failed_step) {
    metric.chainContext = safeTelemetryContext({ ...object(body.failed_step), surface: 'prompt_studio' }, false);
    const phase = metric.chainContext?.phase;
    if (phase) metric.errorCategory = `chain_${phase}_error`;
  }
  // A failed run is a business failure even though advancing it returns its new state with HTTP 200.
  if (metric.activity === 'ai' && run.status === 'failed') {
    metric.success = false;
    metric.errorCategory ??= 'generation_failed';
  }
}

function statusCategory(status: number) {
  if (status === 401) return 'authentication';
  if (status === 403) return 'authorization';
  if (status === 429) return 'rate_limit';
  if (status >= 500) return 'server_error';
  if (status >= 400) return 'validation';
  return undefined;
}

/** Exactly one metric for each authenticated API boundary, including handled failures. */
export function withStudioTelemetry<Args extends unknown[]>(route: string, method: TelemetryMethod, activity: TelemetryActivity, handler: (...args: Args) => Promise<Response>) {
  return async (...args: Args): Promise<Response> => {
    const metric: RequestMetric = { route, method, activity };
    const startedAt = performance.now();
    return requests.run(metric, async () => {
      let status = 500;
      try {
        const response = await handler(...args);
        status = response.status;
        return response;
      } catch (error) {
        observeTelemetryError(error);
        throw error;
      } finally {
        // Capture elapsed time before writing telemetry, so its overhead is not part of latency.
        const durationMs = performance.now() - startedAt;
        if (metric.client) await writeTelemetry(metric.client, {
          route, method, activity, surface: 'prompt_studio', httpStatus: status,
          success: metric.success !== false && status < 400, durationMs,
          errorCategory: metric.errorCategory ?? statusCategory(status), providerStatus: metric.providerStatus,
          model: metric.model, chainContext: metric.chainContext,
        });
      }
    });
  };
}
