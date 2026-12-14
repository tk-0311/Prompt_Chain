import { withStudioTelemetry } from '@/lib/telemetry';
import { requireSuperadmin, json, errorResponse, checkOrigin, HttpError } from '@/lib/server';
import { uuidPattern, type Step, type Run } from '@/lib/domain';
import { loadModelCatalog, loadModelApiKey } from '@/lib/model-catalog';
import { prepareSteps, resolveStepModel } from '@/lib/models';
import { queryRuns, signRun, loadRun } from '@/lib/runs';
import { resolveImageInput,ImageSelectionError } from '@/lib/storage/saved-images';
import { uploadUniqueImage } from '@/lib/storage/image-deduplication';
import { runInputProblem } from '@/lib/run-input';
export const maxDuration = 60;
async function GETHandler(request:Request) {
  try {
    const {client} = await requireSuperadmin(); const params = new URL(request.url).searchParams; const chain = params.get('chain');
    const offset = Number(params.get('offset') ?? 0); if(!Number.isInteger(offset) || offset < 0 || offset > 100000) throw new HttpError(400,'Invalid page.');
    if(chain && !uuidPattern.test(chain)) throw new HttpError(400,'Invalid chain.');
    const {data,error} = await queryRuns(select => {
      const query = client.from('prompt_chain_runs').select(select).order('created_at',{ascending:false}).order('id',{ascending:false}).range(offset,offset+10);
      return chain ? query.eq('chain_id',chain) : query;
    });
    if(error) throw new HttpError(502,'Could not load generated media.');
    return json({runs:await Promise.all(data.slice(0,10).map(run=>signRun(client,run as unknown as Run))),hasMore:data.length>10});
  } catch(error) { return errorResponse(error instanceof ImageSelectionError?new HttpError(error.status,error.message):error); }
}
async function POSTHandler(request:Request) {
  try {
    checkOrigin(request); const {client,user} = await requireSuperadmin();
    if(Number(request.headers.get('content-length')) > 4*1024*1024) throw new HttpError(413,'Upload an image smaller than 3 MB.');
    const form = await request.formData(); const chainId = form.get('chain_id'); const input = form.get('input_text') ?? ''; const file = form.get('image');
    if(typeof chainId !== 'string' || !uuidPattern.test(chainId)) throw new HttpError(400,'Choose a saved chain.');
    if(typeof input !== 'string' || input.length > 10000) throw new HttpError(400,'Keep the input under 10,000 characters.');
    const image = file instanceof File && file.size ? file : null; const selected=form.get('savedImageId');
    const {data:chain,error} = await client.from('prompt_chains').select('*,prompt_chain_steps(*)').eq('id',chainId).maybeSingle();
    if(error || !chain) throw new HttpError(404,'This chain no longer exists.');
    const ordered = chain.prompt_chain_steps.sort((a:{position:number},b:{position:number})=>a.position-b.position).map(({id,title,prompt,model,model_id,include_image,output_type,enabled}:Step)=>({id,title,prompt,model,model_id,include_image,output_type,enabled})).filter((step:Step)=>step.enabled!==false);
    const inputProblem = runInputProblem(ordered, !!image || !!selected);
    if(inputProblem) throw new HttpError(400,inputProblem);
    let steps: Step[];
    try {
      const models = await loadModelCatalog(client);
      steps = prepareSteps(ordered, models);
      await Promise.all([...new Set(steps.map(step => step.model_id))].map(id => loadModelApiKey(client, resolveStepModel(steps.find(step => step.model_id === id)!, models))));
    } catch (error) { throw new HttpError(400, error instanceof Error ? error.message : 'Check model configuration.'); }
    if(!steps.length) throw new HttpError(400,'Add at least one step.');
    const id = crypto.randomUUID(); const inputMedia = [];
    if(image || selected) {
      const photo=await resolveImageInput(client,form);
      const path=photo.path ?? (await uploadUniqueImage(client,{bucket:'caption-images',userId:user.id,bytes:photo.bytes,contentType:photo.mime})).path;
      inputMedia.push({bucket:'caption-images' as const,path,mime_type:photo.mime});
    }
    const inserted = await client.from('prompt_chain_runs').insert({id,chain_id:chain.id,chain_name:chain.name,chain_revision:chain.revision,steps,input_text:input.trim(),input_media:inputMedia,created_by:user.id});
    if(inserted.error) throw new HttpError(502,'Could not start this run. The shared source image is kept for reuse.');
    return json({run:await loadRun(client,id)},201);
  } catch(error) { return errorResponse(error instanceof ImageSelectionError?new HttpError(error.status,error.message):error); }
}

export const GET = withStudioTelemetry('studio.runs', 'GET', 'request', GETHandler);

export const POST = withStudioTelemetry('studio.runs', 'POST', 'request', POSTHandler);
