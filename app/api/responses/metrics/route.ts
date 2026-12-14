import { withStudioTelemetry } from '@/lib/telemetry';
import { requireSuperadmin, json, errorResponse, HttpError } from '@/lib/server';
import {
  addAppResponseMetricRow, appResponseMetricRanges, appResponseMetricsSelect,
  emptyAppResponseMetrics, parseAppResponseMetricsQuery, type AppResponseMetricRow,
} from '@/lib/app-response-metrics';

export const maxDuration = 60;
const pageSize = 200;

async function GETHandler(request: Request) {
  try {
    const { client } = await requireSuperadmin();
    let filters;
    try { filters = parseAppResponseMetricsQuery(new URL(request.url).searchParams); }
    catch (error) { throw new HttpError(400, error instanceof Error ? error.message : 'Invalid metrics filters.'); }

    const now = Date.now();
    const end = new Date(now).toISOString();
    const days = appResponseMetricRanges[filters.range].days;
    const start = days === null ? null : new Date(now - days * 24 * 60 * 60 * 1000).toISOString();
    const signal = AbortSignal.any([request.signal, AbortSignal.timeout(25_000)]);
    const metrics = emptyAppResponseMetrics();
    let cursor: Pick<AppResponseMetricRow, 'id' | 'created_at'> | undefined;

    for (;;) {
      let query = client.from('ai_caption_chain_runs').select(appResponseMetricsSelect)
        .lte('created_at', end)
        .order('created_at', { ascending: false }).order('id', { ascending: false })
        .limit(pageSize).abortSignal(signal);
      if (start) query = query.gte('created_at', start);
      if (filters.surface) query = query.eq('surface', filters.surface);
      if (cursor) query = query.or(`created_at.lt.${cursor.created_at},and(created_at.eq.${cursor.created_at},id.lt.${cursor.id})`);
      const { data, error } = await query;
      if (error) {
        throw new HttpError(503, signal.aborted ? 'The metrics request timed out. Try a shorter date range.' : 'Run metrics are unavailable. Please try again.');
      }
      const rows = (data ?? []) as unknown as AppResponseMetricRow[];
      cursor = rows.at(-1);
      if (!cursor) break;
      for (const row of rows) addAppResponseMetricRow(metrics, row);
    }

    return json({ metrics });
  } catch (error) { return errorResponse(error); }
}

export const GET = withStudioTelemetry('studio.responses.metrics', 'GET', 'request', GETHandler);
