import { withStudioTelemetry } from '@/lib/telemetry';
import { requireSuperadmin, json, errorResponse, HttpError } from '@/lib/server';
import { APP_RESPONSE_PAGE_SIZE, appResponseSummarySelect, parseAppResponseQuery, type AppResponseSummary } from '@/lib/app-responses';

async function GETHandler(request: Request) {
  try {
    const { client } = await requireSuperadmin();
    let filters;
    try { filters = parseAppResponseQuery(new URL(request.url).searchParams); }
    catch (error) { throw new HttpError(400, error instanceof Error ? error.message : 'Invalid response history filters.'); }
    let query = client.from('ai_caption_chain_runs').select(appResponseSummarySelect)
      .order('created_at', { ascending: false }).order('id', { ascending: false })
      .range(filters.offset, filters.offset + APP_RESPONSE_PAGE_SIZE);
    if (filters.surface) query = query.eq('surface', filters.surface);
    const { data, error } = await query;
    if (error) throw new HttpError(503, 'App response history is unavailable. Please try again later.');
    const runs = (data ?? []) as AppResponseSummary[];
    return json({ runs: runs.slice(0, APP_RESPONSE_PAGE_SIZE), hasMore: runs.length > APP_RESPONSE_PAGE_SIZE });
  } catch (error) { return errorResponse(error); }
}

export const GET = withStudioTelemetry('studio.responses', 'GET', 'request', GETHandler);
