import 'server-only';
import type { SupabaseClient } from '@supabase/supabase-js';
import type { Run } from './domain';
import { HttpError } from './server';
import { signRunMedia } from './run-media';
const runFields = 'id,display_name,notes,edit_revision,chain_id,chain_name,chain_revision,steps,input_text,input_media,status,next_step,error,created_at';
const outputFields = 'position,title,model,text,media,duration_ms';

export async function queryRuns<T extends { error: { code: string; message: string } | null }>(execute: (select: string) => PromiseLike<T>): Promise<T> {
  const result = await execute(`${runFields},prompt_chain_run_steps(${outputFields},cost_attempt)`);
  // A Studio deployment can precede the optional usage-history migration.
  if (result.error?.code === '42703' && result.error.message.includes('cost_attempt')) {
    return execute(`${runFields},prompt_chain_run_steps(${outputFields})`);
  }
  return result;
}

export async function signRun(client: SupabaseClient, run: Run): Promise<Run> {
  return signRunMedia(run, async (path, bucket) => {
    const {data,error} = await client.storage.from(bucket).createSignedUrl(path,3600);
    if(error || !data?.signedUrl) throw new Error('Media URL unavailable.');
    return data.signedUrl;
  });
}
export async function loadRun(client: SupabaseClient,id:string) {
  const {data,error} = await queryRuns(select => client.from('prompt_chain_runs').select(select).eq('id',id).maybeSingle());
  if(error) throw new HttpError(502,'Could not load this run.'); if(!data) throw new HttpError(404,'Run not found.'); return signRun(client,data as unknown as Run);
}
