import { withStudioTelemetry } from '@/lib/telemetry';
import { requireSuperadmin, json, errorResponse, checkOrigin, readJson, HttpError } from '@/lib/server';
import { parseChain } from '@/lib/domain';
import { loadModelCatalog } from '@/lib/model-catalog';
import { prepareSteps } from '@/lib/models';
async function GETHandler() {
  try { const {client} = await requireSuperadmin(); const {data,error} = await client.from('prompt_chains').select('*,prompt_chain_steps(*)').order('updated_at',{ascending:false});
    if(error) throw new HttpError(502,'Could not load chains.'); return json({chains:data});
  } catch(error) { return errorResponse(error); }
}
async function POSTHandler(request: Request) {
  try {
    checkOrigin(request); const {client} = await requireSuperadmin(); let body;
    try { body = parseChain(await readJson(request)); } catch(error) { if(error instanceof HttpError) throw error; throw new HttpError(400,error instanceof Error ? error.message : 'Invalid chain.'); }
    try { body.steps = prepareSteps(body.steps, await loadModelCatalog(client)); } catch (error) { throw new HttpError(400, error instanceof Error ? error.message : 'Check the selected models.'); }
    const {data,error} = await client.rpc('save_prompt_chain', {p_id:body.id,p_revision:body.revision,p_name:body.name,p_description:body.description,p_steps:body.steps});
    if (error?.code === '40001' && error.details === 'prompt_studio_model_changed') throw new HttpError(409, 'The selected model changed. Refresh models before saving.');
    if(error) throw new HttpError(error.code === '40001' ? 409 : 400,error.code === '40001' ? 'This chain changed in another tab. Reload it before saving.' : 'Could not save this chain. Check its steps and try again.');
    return json({id:data});
  } catch(error) { return errorResponse(error); }
}

export const GET = withStudioTelemetry('studio.chains', 'GET', 'request', GETHandler);

export const POST = withStudioTelemetry('studio.chains', 'POST', 'request', POSTHandler);
