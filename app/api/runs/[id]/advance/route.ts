import { requireSuperadmin, json, errorResponse, checkOrigin, HttpError, readJson } from '@/lib/server';
import { uuidPattern, buildPrompt, type Run, type Output, type Media } from '@/lib/domain';
import { generateWithModel } from '@/lib/ai-provider';
import { loadModelCatalog, loadModelApiKey } from '@/lib/model-catalog';
import { resolveStepModel, validateModelInput } from '@/lib/models';
import { loadRun } from '@/lib/runs';
export const maxDuration = 60;
export async function POST(request:Request,context:{params:Promise<{id:string}>}) {
  try {
    checkOrigin(request); const {client,user} = await requireSuperadmin(); const {id} = await context.params;
    if(!uuidPattern.test(id)) throw new HttpError(400,'Invalid run.');
    const body = await readJson(request);
    const claimed = await client.rpc('claim_prompt_chain_step',{p_run_id:id,p_retry:body.retry === true});
    if(claimed.error) throw new HttpError(claimed.error.code === '55P03' ? 409 : 400,claimed.error.code === '55P03' ? 'A step is already running. Refresh the run shortly.' : 'This run cannot advance. Refresh it, then retry the interrupted step.');
    const run = claimed.data as Run & {lease_token:string}; const uploaded:string[] = []; const started = Date.now();
    try {
      const step = run.steps[run.next_step]; if(!step) throw new Error('This run has no next step.');
      const {data:prior,error} = await client.from('prompt_chain_run_steps').select('position,title,model,text,media,duration_ms').eq('run_id',id).order('position');
      if(error) throw new Error('Could not load previous step outputs.'); const outputs = prior as Output[];
      const images: Media[] = [...(step.include_image ? run.input_media : []),...(outputs.at(-1)?.media ?? [])].slice(0,3);
      const model = resolveStepModel(step, await loadModelCatalog(client));
      validateModelInput(model, images.length > 0, step.output_type);
      const key = await loadModelApiKey(client, model);
      const imageData = await Promise.all(images.map(async media=> {
        const download = await client.storage.from('prompt-chain-media').download(media.path);
        if(download.error) throw new Error('Could not read an input image.');
        return {mimeType:media.mime_type,base64:Buffer.from(await download.data.arrayBuffer()).toString('base64')};
      }));
      const result = await generateWithModel(model,key,buildPrompt(step,run.input_text,outputs),imageData,step.output_type);
      const media:Media[] = [];
      for(const image of result.media) {
        const path = `${user.id}/${id}/${run.next_step}-${crypto.randomUUID()}.${image.mimeType === 'image/jpeg' ? 'jpg' : image.mimeType.split('/')[1]}`;
        const upload = await client.storage.from('prompt-chain-media').upload(path,image.bytes,{contentType:image.mimeType,upsert:false});
        if(upload.error) throw new Error('Could not save the generated image.'); uploaded.push(path); media.push({path,mime_type:image.mimeType});
      }
      const saved = await client.rpc('finish_prompt_chain_step',{p_run_id:id,p_token:run.lease_token,p_output:{text:result.text,media,duration_ms:Date.now()-started}});
      if(saved.error) throw new Error('Could not save this output. Refresh before retrying.');
    } catch(error) {
      if(uploaded.length) await client.storage.from('prompt-chain-media').remove(uploaded);
      const message = error instanceof Error ? error.message : 'The step could not be completed.';
      const failed = await client.from('prompt_chain_runs').update({status:'failed',error:message.slice(0,500),lease_token:null,lease_expires_at:null,updated_at:new Date().toISOString()}).eq('id',id).eq('lease_token',run.lease_token);
      if(failed.error) throw new HttpError(502,'Could not record this interruption. Refresh the run before retrying.');
    }
    return json({run:await loadRun(client,id)});
  } catch(error) { return errorResponse(error); }
}
