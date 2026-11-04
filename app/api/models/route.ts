import { requireSuperadmin, json, errorResponse, HttpError } from '@/lib/server';
import { catalogForEditor } from '@/lib/model-catalog';
export async function GET() {
  try {
    const { client } = await requireSuperadmin();
    try { return json(await catalogForEditor(client)); }
    catch (error) { throw new HttpError(503, error instanceof Error ? error.message : 'Could not load models.'); }
  } catch (error) { return errorResponse(error); }
}
