import { requireSuperadmin, json, errorResponse, checkOrigin, HttpError } from '@/lib/server';
import { uuidPattern, type Step, type Run } from '@/lib/domain';
import { imageMime } from '@/lib/gemini';
import { loadModelCatalog, loadModelApiKey } from '@/lib/model-catalog';
import { prepareSteps, resolveStepModel } from '@/lib/models';
import { runSelect, signRun, loadRun } from '@/lib/runs';
import { runInputProblem } from '@/lib/run-input';
export const maxDuration = 60;
export async function GET(request:Request) {
  try {
    const {client} = await requireSuperadmin(); const params = new URL(request.url).searchParams; const chain = params.get('chain');
    const offset = Number(params.get('offset') ?? 0); if(!Number.isInteger(offset) || offset < 0 || offset > 100000) throw new HttpError(400,'Invalid page.');
    let query = client.from('prompt_chain_runs').select(runSelect).order('created_at',{ascending:false}).order('id',{ascending:false}).range(offset,offset+10);
    if(chain) { if(!uuidPattern.test(chain)) throw new HttpError(400,'Invalid chain.'); query = query.eq('chain_id',chain); }
    const {data,error} = await query; if(error) throw new HttpError(502,'Could not load generated media.');
    return json({runs:await Promise.all(data.slice(0,10).map(run=>signRun(client,run as unknown as Run))),hasMore:data.length>10});
  } catch(error) { return errorResponse(error); }
}
export async function POST(request:Request) {
  try {
    checkOrigin(request); const {client,user} = await requireSuperadmin();
    if(Number(request.headers.get('content-length')) > 4*1024*1024) throw new HttpError(413,'Upload an image smaller than 3 MB.');
    const form = await request.formData(); const chainId = form.get('chain_id'); const input = form.get('input_text') ?? ''; const file = form.get('image');
    if(typeof chainId !== 'string' || !uuidPattern.test(chainId)) throw new HttpError(400,'Choose a saved chain.');
    if(typeof input !== 'string' || input.length > 10000) throw new HttpError(400,'Keep the input under 10,000 characters.');
    const image = file instanceof File && file.size ? file : null;
    const {data:chain,error} = await client.from('prompt_chains').select('*,prompt_chain_steps(*)').eq('id',chainId).maybeSingle();
    if(error || !chain) throw new HttpError(404,'This chain no longer exists.');
    const ordered = chain.prompt_chain_steps.sort((a:{position:number},b:{position:number})=>a.position-b.position).map(({id,title,prompt,model,model_id,include_image,output_type,enabled}:Step)=>({id,title,prompt,model,model_id,include_image,output_type,enabled})).filter((step:Step)=>step.enabled!==false);
    const inputProblem = runInputProblem(ordered, !!image);
    if(inputProblem) throw new HttpError(400,inputProblem);
    let steps: Step[];
    try {
      const models = await loadModelCatalog(client);
      steps = prepareSteps(ordered, models);
      await Promise.all([...new Set(steps.map(step => step.model_id))].map(id => loadModelApiKey(client, resolveStepModel(steps.find(step => step.model_id === id)!, models))));
    } catch (error) { throw new HttpError(400, error instanceof Error ? error.message : 'Check model configuration.'); }
    if(!steps.length) throw new HttpError(400,'Add at least one step.');
    const id = crypto.randomUUID(); const inputMedia = [];
    if(image) {
      if(image.size > 3*1024*1024) throw new HttpError(413,'Upload an image smaller than 3 MB.');
      const bytes = new Uint8Array(await image.arrayBuffer()); const mime = imageMime(bytes);
      if(!mime) throw new HttpError(400,'Upload a PNG, JPEG, or WebP image.');
      const path = `${user.id}/${id}/input.${mime === 'image/jpeg' ? 'jpg' : mime.split('/')[1]}`;
      const upload = await client.storage.from('prompt-chain-media').upload(path,bytes,{contentType:mime,upsert:false});
      if(upload.error) throw new HttpError(502,'Could not upload the source image.'); inputMedia.push({path,mime_type:mime});
    }
    const inserted = await client.from('prompt_chain_runs').insert({id,chain_id:chain.id,chain_name:chain.name,chain_revision:chain.revision,steps,input_text:input.trim(),input_media:inputMedia,created_by:user.id});
    if(inserted.error) { if(inputMedia.length) await client.storage.from('prompt-chain-media').remove(inputMedia.map(m=>m.path)); throw new HttpError(502,'Could not start this run.'); }
    return json({run:await loadRun(client,id)},201);
  } catch(error) { return errorResponse(error); }
}
