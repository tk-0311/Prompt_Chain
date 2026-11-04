import { requireSuperadmin, json, errorResponse, checkOrigin, HttpError } from '@/lib/server';
import { uuidPattern } from '@/lib/domain';
export async function DELETE(request: Request, context: {params:Promise<{id:string}>}) {
  try {
    checkOrigin(request); const {client} = await requireSuperadmin(); const {id} = await context.params;
    if(!uuidPattern.test(id)) throw new HttpError(400,'Invalid chain.');
    const {data,error} = await client.from('prompt_chains').delete().eq('id',id).select('id');
    if(error) throw new HttpError(502,'Could not delete this chain.');
    if(!data.length) throw new HttpError(404,'This chain no longer exists.');
    return json({ok:true});
  } catch(error) { return errorResponse(error); }
}
