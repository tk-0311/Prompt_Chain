import 'server-only';
import type { SupabaseClient } from '@supabase/supabase-js';
import type { Run, Media } from './domain';
import { HttpError } from './server';
export const runSelect = 'id,chain_id,chain_name,chain_revision,steps,input_text,input_media,status,next_step,error,created_at,prompt_chain_run_steps(position,title,model,text,media,duration_ms)';
export async function signRun(client: SupabaseClient, run: Run): Promise<Run> {
  const sign = async (media: Media[]) => Promise.all(media.map(async item=> {
    const {data,error} = await client.storage.from('prompt-chain-media').createSignedUrl(item.path,3600);
    if(error) throw new HttpError(502,'Could not load this run’s media.'); return {...item,url:data.signedUrl};
  }));
  return {...run,input_media:await sign(run.input_media),prompt_chain_run_steps:await Promise.all([...run.prompt_chain_run_steps].sort((a,b)=>a.position-b.position).map(async step=>({...step,media:await sign(step.media)})))};
}
export async function loadRun(client: SupabaseClient,id:string) {
  const {data,error} = await client.from('prompt_chain_runs').select(runSelect).eq('id',id).maybeSingle();
  if(error) throw new HttpError(502,'Could not load this run.'); if(!data) throw new HttpError(404,'Run not found.'); return signRun(client,data as unknown as Run);
}
