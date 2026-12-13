import { withStudioTelemetry } from '@/lib/telemetry';
import { requireSuperadmin, json, errorResponse, HttpError, checkOrigin, readJson } from '@/lib/server';
import { uuidPattern } from '@/lib/domain';
import { loadRun } from '@/lib/runs';
import { parseRunChange, runChangeError } from '@/lib/run-management';
type Context={params:Promise<{id:string}>};
async function idFor(context:Context){const {id}=await context.params;if(!uuidPattern.test(id))throw new HttpError(400,'Invalid run.');return id;}
async function GETHandler(_request:Request,context:Context) {
  try {const {client}=await requireSuperadmin();return json({run:await loadRun(client,await idFor(context))});}
  catch(error){return errorResponse(error);}
}
async function change(request:Request,context:Context,deleting:boolean){
  try{
    checkOrigin(request);const {client}=await requireSuperadmin();const id=await idFor(context);
    const body=await readJson(request);let fields;
    try{fields=parseRunChange(body,deleting);}catch(error){throw new HttpError(400,(error as Error).message);}
    const result=deleting?await client.rpc('delete_prompt_chain_run',{p_id:id,p_revision:fields.revision})
      :await client.rpc('update_prompt_chain_run',{p_id:id,p_revision:fields.revision,p_name:fields.name,p_input:fields.input,p_notes:fields.notes});
    if(result.error){const issue=runChangeError(result.error.code);throw new HttpError(issue.status,issue.message);}
    if(!result.data)throw new HttpError(404,'This run is no longer available.');
    return json(deleting?{deleted:true}:{run:await loadRun(client,id)});
  }catch(error){return errorResponse(error);}
}
async function PUTHandler(request:Request,context:Context){return change(request,context,false);}
async function DELETEHandler(request:Request,context:Context){return change(request,context,true);}

export const GET = withStudioTelemetry('studio.run', 'GET', 'request', GETHandler);

export const PUT = withStudioTelemetry('studio.run', 'PUT', 'request', PUTHandler);

export const DELETE = withStudioTelemetry('studio.run', 'DELETE', 'request', DELETEHandler);
