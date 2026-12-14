import { withStudioTelemetry, observeTelemetryError, observeTelemetryModel } from '@/lib/telemetry';
import { requireSuperadmin, json, errorResponse, checkOrigin, HttpError, readJson } from '@/lib/server';
import { uuidPattern, buildPrompt, type Run, type Output, type Media } from '@/lib/domain';
import { generateWithModel } from '@/lib/ai-provider';
import { loadModelCatalog, loadModelApiKey } from '@/lib/model-catalog';
import { resolveStepModel, validateModelInput } from '@/lib/models';
import { uploadUniqueImage } from '@/lib/storage/image-deduplication';
import { loadRun } from '@/lib/runs';
import type { CostAttempt } from '@/lib/run-cost';
export const maxDuration = 60;
async function POSTHandler(request:Request,context:{params:Promise<{id:string}>}) {
  try {
    checkOrigin(request); const {client,user} = await requireSuperadmin(); const {id} = await context.params;
    if(!uuidPattern.test(id)) throw new HttpError(400,'Invalid run.');
    const body = await readJson(request);
    const claimed = await client.rpc('claim_prompt_chain_step',{p_run_id:id,p_retry:body.retry === true});
    if(claimed.error) throw new HttpError(claimed.error.code === '55P03' ? 409 : 400,claimed.error.code === '55P03' ? 'A step is already running. Refresh the run shortly.' : 'This run cannot advance. Refresh it, then retry the interrupted step.');
    const run = claimed.data as Run & {lease_token:string}; const started = Date.now();
    let costAttempt: CostAttempt | undefined;
    try {
      const step = run.steps[run.next_step]; if(!step) throw new Error('This run has no next step.');
      const {data:prior,error} = await client.from('prompt_chain_run_steps').select('position,title,model,text,media,duration_ms').eq('run_id',id).order('position');
      if(error) throw new Error('Could not load previous step outputs.'); const outputs = prior as Output[];
      const images: Media[] = [...(step.include_image ? run.input_media : []),...(outputs.at(-1)?.media ?? [])].slice(0,3);
      const model = resolveStepModel(step, await loadModelCatalog(client));
      observeTelemetryModel(model.model_id);
      validateModelInput(model, images.length > 0, step.output_type);
      const key = await loadModelApiKey(client, model);
      const imageData = await Promise.all(images.map(async media=> {
        const download = await client.storage.from(media.bucket ?? 'prompt-chain-media').download(media.path);
        if(download.error) throw new Error('Could not read an input image.');
        return {mimeType:media.mime_type,base64:Buffer.from(await download.data.arrayBuffer()).toString('base64')};
      }));
      const attempt: CostAttempt = { id: crypto.randomUUID(), position: run.next_step, cost: null };
      costAttempt = attempt;
      const result = await generateWithModel(model,key,buildPrompt(step,run.input_text,outputs),imageData,step.output_type,undefined,cost=>{
        attempt.cost = cost;
      });
      const media:Media[] = [];
      for(const image of result.media) {
        if(image.bytes.length > 3*1024*1024) throw new Error('The generated image exceeds the shared 3 MB image limit.');
        const stored = await uploadUniqueImage(client,{bucket:'caption-images',userId:user.id,bytes:image.bytes,contentType:image.mimeType});
        media.push({bucket:'caption-images',path:stored.path,mime_type:image.mimeType});
      }
      const saved = await client.rpc('finish_prompt_chain_step',{p_run_id:id,p_token:run.lease_token,p_output:{text:result.text,media,duration_ms:Date.now()-started,cost_attempt:attempt}});
      if(saved.error) throw new Error('Could not save this output. Refresh before retrying.');
    } catch(error) {
      observeTelemetryError(error);
      const message = error instanceof Error ? error.message : 'The step could not be completed.';
      const failed = await client.from('prompt_chain_runs').update({status:'failed',error:message.slice(0,500),lease_token:null,lease_expires_at:null,updated_at:new Date().toISOString()}).eq('id',id).eq('lease_token',run.lease_token);
      if(failed.error) throw new HttpError(502,'Could not record this interruption. Refresh the run before retrying.');
    }
    return json({run:await loadRun(client,id),costAttempt});
  } catch(error) { return errorResponse(error); }
}

export const POST = withStudioTelemetry('studio.runs.advance', 'POST', 'ai', POSTHandler);
