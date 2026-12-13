import { withStudioTelemetry, observeTelemetryError } from '@/lib/telemetry';
import { serviceIdentity } from '@/lib/service-auth';
import { catalogForEditor } from '@/lib/model-catalog';
import { HttpError, errorResponse, json } from '@/lib/server';
async function POSTHandler(request: Request) {
  try {
    const { client, user } = await serviceIdentity(request);
    const { data: profile, error } = await client.from('profiles').select('role,is_superadmin').eq('user_id', user.id).single();
    if (error || (profile.role !== 'admin' && profile.is_superadmin !== true)) throw new HttpError(403, 'Admin access required.');
    return json({ version: 1, ...await catalogForEditor(client) });
  } catch (error) {
    observeTelemetryError(error); return errorResponse(error); }
}

export const POST = withStudioTelemetry('studio.service.catalog', 'POST', 'request', POSTHandler);
