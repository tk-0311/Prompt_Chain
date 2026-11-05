import 'server-only';
import type { SupabaseClient } from '@supabase/supabase-js';
import type { Run } from './domain';
import { HttpError } from './server';
import { signRunMedia } from './run-media';
export const runSelect = 'id,display_name,notes,edit_revision,chain_id,chain_name,chain_revision,steps,input_text,input_media,status,next_step,error,created_at,prompt_chain_run_steps(position,title,model,text,media,duration_ms)';
export async function signRun(client: SupabaseClient, run: Run): Promise<Run> {
  return signRunMedia(run, async (path, bucket) => {
    const {data,error} = await client.storage.from(bucket).createSignedUrl(path,3600);
    if(error || !data?.signedUrl) throw new Error('Media URL unavailable.');
    return data.signedUrl;
  });
}
export async function loadRun(client: SupabaseClient,id:string) {
  const {data,error} = await client.from('prompt_chain_runs').select(runSelect).eq('id',id).maybeSingle();
  if(error) throw new HttpError(502,'Could not load this run.'); if(!data) throw new HttpError(404,'Run not found.'); return signRun(client,data as unknown as Run);
}
