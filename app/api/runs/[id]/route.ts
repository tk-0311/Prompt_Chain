import { requireSuperadmin, json, errorResponse, HttpError } from '@/lib/server';
import { uuidPattern } from '@/lib/domain';
import { loadRun } from '@/lib/runs';
export async function GET(_request:Request,context:{params:Promise<{id:string}>}) {
  try { const {client} = await requireSuperadmin(); const {id} = await context.params; if(!uuidPattern.test(id)) throw new HttpError(400,'Invalid run.'); return json({run:await loadRun(client,id)}); }
  catch(error) { return errorResponse(error); }
}
