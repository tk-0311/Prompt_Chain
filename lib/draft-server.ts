import 'server-only';
import type { SupabaseClient } from '@supabase/supabase-js';
import { HttpError } from './server';
import { parseDraftForm, draftError } from './caption-drafts';
import { signCaptionMediaItem, type CaptionMediaRecord } from './caption-media';
import { resolveImageInput, ImageSelectionError } from './storage/saved-images';
import { uploadUniqueImage } from './storage/image-deduplication';

export const draftFields = 'id,image_path,prompt,model,style,captions,published_generation_id,selected_index,created_at,edit_revision';
export async function readDraft(client: SupabaseClient, id: string): Promise<CaptionMediaRecord> {
  const { data, error } = await client.from('caption_drafts').select(draftFields).eq('id', id).maybeSingle();
  if (error) throw new HttpError(503, 'Drafts are unavailable. Please try again.');
  if (!data) throw new HttpError(404, 'This draft is no longer available.');
  return data;
}
export async function draftItem(client: SupabaseClient, row: CaptionMediaRecord) {
  return signCaptionMediaItem('drafts', row, async path => {
    const { data, error } = await client.storage.from('caption-images').createSignedUrl(path, 3600);
    if (error || !data?.signedUrl) throw new Error('Image unavailable.');
    return data.signedUrl;
  });
}
export async function readDraftForm(request: Request, editing: boolean) {
  if (Number(request.headers.get('content-length')) > 4 * 1024 * 1024) throw new HttpError(413, 'Choose an image up to 3 MB.');
  let form: FormData;
  try { form = await request.formData(); } catch { throw new HttpError(400, 'Submit the draft as a form.'); }
  try { return { form, fields: parseDraftForm(form, editing) }; }
  catch (error) { throw new HttpError(400, error instanceof Error ? error.message : 'Invalid draft fields.'); }
}
export async function draftPhoto(client: SupabaseClient, userId: string, form: FormData) {
  try {
    const photo = await resolveImageInput(client, form);
    return photo.path ?? (await uploadUniqueImage(client, { bucket: 'caption-images', userId, bytes: photo.bytes, contentType: photo.mime })).path;
  } catch (error) {
    if (error instanceof ImageSelectionError) throw new HttpError(error.status, error.message);
    throw new HttpError(502, 'Could not save the draft photo. Please try again.');
  }
}
export function draftRpcError(code?: string): never {
  const issue = draftError(code);
  throw new HttpError(issue.status, issue.message);
}
