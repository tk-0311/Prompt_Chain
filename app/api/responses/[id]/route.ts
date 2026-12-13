import { withStudioTelemetry } from '@/lib/telemetry';
import { requireSuperadmin, json, errorResponse, HttpError } from '@/lib/server';
import { appResponseSummarySelect, parseAppResponseId, type AppResponseRun } from '@/lib/app-responses';

async function GETHandler(_request: Request, context: { params: Promise<{ id: string }> }) {
  try {
    const { client } = await requireSuperadmin();
    const { id: requestedId } = await context.params;
    let id;
    try { id = parseAppResponseId(requestedId); }
    catch (error) { throw new HttpError(400, error instanceof Error ? error.message : 'Invalid response history ID.'); }
    const { data, error } = await client.from('ai_caption_chain_runs')
      .select(`${appResponseSummarySelect},steps`).eq('id', id).maybeSingle();
    if (error) throw new HttpError(503, 'These app responses are unavailable. Please try again later.');
    if (!data) throw new HttpError(404, 'This app response history could not be found.');
    return json({ run: data as unknown as AppResponseRun });
  } catch (error) { return errorResponse(error); }
}

export const GET = withStudioTelemetry('studio.response', 'GET', 'request', GETHandler);
