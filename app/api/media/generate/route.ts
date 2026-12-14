import { withStudioTelemetry, observeTelemetryError, observeTelemetryModel } from '@/lib/telemetry';
import { requireSuperadmin,checkOrigin,HttpError,json,errorResponse } from '@/lib/server';
import { ChainFailure } from '@/lib/chain-diagnostics';
import { uuidPattern,type Output,type Step } from '@/lib/domain';
import { parseCaptionPromptChain } from '@/lib/chain-contract';
import { resolveImageInput,assertImageInputUnchanged,ImageSelectionError } from '@/lib/storage/saved-images';
import { loadModelCatalog,loadModelApiKey } from '@/lib/model-catalog';
import { runCaptionChain } from '@/lib/caption-chain-runner';
import { withChainResponseHistory,type ResponseObserver } from '@/lib/chain-responses';
import { uploadUniqueImage } from '@/lib/storage/image-deduplication';
import { signCaptionMediaItem } from '@/lib/caption-media';
import { getCaptionImageDescription, saveCaptionImageDescription } from '@/lib/caption-image-descriptions';
import { imageFingerprint } from '@/lib/storage/image-deduplication';
export const maxDuration=300;

async function POSTHandler(request:Request) {
  try {
    checkOrigin(request);const {client,user}=await requireSuperadmin();
    if(Number(request.headers.get('content-length'))>4*1024*1024)throw new HttpError(413,'Choose an image up to 3 MB.');
    const form=await request.formData();const id=form.get('chain_id');const input=form.get('input_text')??'';
    if(typeof id!=='string'||!uuidPattern.test(id))throw new HttpError(400,'Choose a saved prompt chain.');
    if(typeof input!=='string'||input.length>10000)throw new HttpError(400,'Keep starting text within 10,000 characters.');
    const photo=await resolveImageInput(client,form);const bytes=photo.bytes;const mime=photo.mime;
    const {data:saved,error}=await client.from('prompt_chains').select('*,prompt_chain_steps(*)').eq('id',id).maybeSingle();
    if(error||!saved)throw new HttpError(404,'This chain is unavailable.');
    const chain=parseCaptionPromptChain({...saved,steps:[...saved.prompt_chain_steps].sort((a:Step & {position:number},b:Step & {position:number})=>a.position-b.position)});
    if(!chain)throw new HttpError(400,'Caption media needs a source image on the first enabled step and text output from every enabled step.');
    const imageHash=await imageFingerprint(bytes);
    const cachedImageDescription=await getCaptionImageDescription(client,imageHash);
    const allowance=await client.rpc('claim_caption_attempt');
    if(allowance.error)throw new HttpError(503,'Could not check the caption generation allowance.');
    if(!allowance.data)throw new HttpError(429,'Your daily caption-set allowance has been reached.');
    const catalog={models:await loadModelCatalog(client)};
    const active=chain.steps.filter(step=>step.enabled!==false);
    const responses:Output[]=[];
    const result=await withChainResponseHistory(client,catalog,chain,'prompt_studio',async (capture,readCostAttempts)=>{
      const recordResponse:ResponseObserver=(index,text,duration)=>{
        capture(index,text,duration);
        responses.push({position:index,title:active[index].title,model:active[index].model,text,media:[],duration_ms:duration});
      };
      recordResponse.startCostAttempt=capture.startCostAttempt;
      recordResponse.reuseImageDescription=capture.reuseImageDescription;
      const generated=await runCaptionChain(catalog,chain,'all',cachedImageDescription?undefined:{mimeType:mime,base64:Buffer.from(bytes).toString('base64')},
        model=>loadModelApiKey(client,model),()=>{},undefined,recordResponse,cachedImageDescription ?? undefined,input.trim()||undefined);
      return {...generated,costAttempts:readCostAttempts()};
    });
    observeTelemetryModel(result.model);
    await assertImageInputUnchanged(client,photo);
    const reusePath=photo.path&&(cachedImageDescription||photo.path.split('/')[0].toLowerCase()===user.id.toLowerCase());
    const image=reusePath?{path:photo.path!}:await uploadUniqueImage(client,{bucket:'caption-images',userId:user.id,bytes,contentType:mime});
    if(!cachedImageDescription&&result.imageDescription) {
      try {
        if(!await saveCaptionImageDescription(client,imageHash,image.path,result.imageDescription,image.path===photo.path?photo.updatedAt:undefined)) console.warn('[caption-image-description] Description skipped because the saved image version changed or is unavailable.');
      } catch(error) {
        console.error('[caption-image-description] Cache write failed:',(error as {code?:string}).code??'unknown');
      }
    }
    const prompt=`Caption chain: ${active.map(step=>step.title).join(' → ')}`.slice(0,3000);
    const draft=await client.rpc('save_caption_draft',{p_image_path:image.path,p_prompt:prompt,p_model:result.model,p_style:'mixed',p_captions:result.captions});
    if(draft.error||!draft.data)throw new HttpError(draft.error?.code==='P0001'?429:502,'Could not save the caption options. Please try again.');
    const association=await client.rpc('link_prompt_chain_caption_media',{p_chain_id:chain.id,p_chain_name:chain.name,p_chain_revision:chain.revision,p_draft_id:draft.data});
    if(association.error)throw new HttpError(502,'Captions were saved, but their chain link could not be saved.');
    const {data:record,error:readError}=await client.from('caption_drafts').select('id,image_path,prompt,model,style,captions,published_generation_id,selected_index,created_at,edit_revision').eq('id',draft.data).single();
    if(readError||!record)throw new HttpError(502,'Captions were saved, but could not be loaded. Refresh the media library.');
    const item=await signCaptionMediaItem('drafts',record,async path=>{
      const signed=await client.storage.from('caption-images').createSignedUrl(path,3600);
      if(signed.error||!signed.data?.signedUrl)throw new Error('Image unavailable');return signed.data.signedUrl;
    });
    return json({result:{chain:{id:chain.id,name:chain.name,revision:chain.revision},draft:item,responses,costAttempts:result.costAttempts}});
  }catch(error){observeTelemetryError(error);if(error instanceof ChainFailure)return json({error:error.message,failed_step:error.context},error.httpStatus);return errorResponse(error instanceof ImageSelectionError?new HttpError(error.status,error.message):error);}
}

export const POST = withStudioTelemetry('studio.media.generate', 'POST', 'ai', POSTHandler);
