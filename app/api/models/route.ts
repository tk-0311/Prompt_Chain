import { withStudioTelemetry } from '@/lib/telemetry';
import { requireSuperadmin, json, errorResponse, HttpError } from '@/lib/server';
import { catalogForEditor } from '@/lib/model-catalog';
async function GETHandler() {
  try {
    const { client } = await requireSuperadmin();
    try { return json(await catalogForEditor(client)); }
    catch (error) { throw new HttpError(503, error instanceof Error ? error.message : 'Could not load models.'); }
  } catch (error) { return errorResponse(error); }
}

export const GET = withStudioTelemetry('studio.models', 'GET', 'request', GETHandler);
