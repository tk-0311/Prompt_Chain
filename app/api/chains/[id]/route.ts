import { withStudioTelemetry } from '@/lib/telemetry';
import { requireSuperadmin, json, errorResponse, checkOrigin, HttpError } from '@/lib/server';
import { uuidPattern } from '@/lib/domain';
async function DELETEHandler(request: Request, context: {params:Promise<{id:string}>}) {
  try {
    checkOrigin(request); const {client} = await requireSuperadmin(); const {id} = await context.params;
    if(!uuidPattern.test(id)) throw new HttpError(400,'Invalid chain.');
    const {data,error} = await client.from('prompt_chains').delete().eq('id',id).select('id');
    if(error) throw new HttpError(error.code==='23503'?409:502,error.code==='23503'?'This chain is assigned to a caption application. Reassign that application before deleting it.':'Could not delete this chain.');
    if(!data.length) throw new HttpError(404,'This chain no longer exists.');
    return json({ok:true});
  } catch(error) { return errorResponse(error); }
}

export const DELETE = withStudioTelemetry('studio.chain', 'DELETE', 'request', DELETEHandler);
