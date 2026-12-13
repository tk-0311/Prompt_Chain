import { withStudioTelemetry } from '@/lib/telemetry';
import { requireSuperadmin, json, errorResponse, HttpError } from '@/lib/server';
import { CAPTION_MEDIA_PAGE_SIZE, parseCaptionMediaQuery, signCaptionMediaItem, type CaptionMediaRecord } from '@/lib/caption-media';

async function GETHandler(request: Request) {
  try {
    const { client } = await requireSuperadmin();
    let filters;
    try { filters = parseCaptionMediaQuery(new URL(request.url).searchParams); }
    catch (error) { throw new HttpError(400, error instanceof Error ? error.message : 'Invalid caption media filters.'); }
    const table = filters.kind === 'published' ? 'ai_generations' : 'caption_drafts';
    const fields = filters.kind === 'published'
      ? 'id,caption,style,created_at,image_path'
      : 'id,prompt,captions,style,model,created_at,image_path,published_generation_id,selected_index,edit_revision';
    const query = filters.chain
      ? filters.kind === 'published'
        ? client.from('prompt_chain_published_media').select(`published:ai_generations(${fields})`).eq('chain_id', filters.chain)
        : client.from('prompt_chain_caption_media').select(`draft:caption_drafts(${fields})`).eq('chain_id', filters.chain)
      : client.from(table).select(fields);
    const { data, error } = await query
      .order('created_at', { ascending: false }).order('id', { ascending: false })
      .range(filters.offset, filters.offset + CAPTION_MEDIA_PAGE_SIZE);
    if (error) throw new HttpError(503, 'Caption media is unavailable. Please try again later.');
    const rows = (filters.chain ? (data ?? []).map(row => (row as unknown as { draft?: CaptionMediaRecord; published?: CaptionMediaRecord })[filters.kind === 'published' ? 'published' : 'draft']).filter(Boolean) : data ?? []) as unknown as CaptionMediaRecord[];
    const items = await Promise.all(rows.slice(0, CAPTION_MEDIA_PAGE_SIZE).map(row => signCaptionMediaItem(filters.kind, row, async path => {
      const { data, error } = await client.storage.from('caption-images').createSignedUrl(path, 3600);
      if (error || !data?.signedUrl) throw new Error('Caption image unavailable.');
      return data.signedUrl;
    })));
    return json({ items, hasMore: rows.length > CAPTION_MEDIA_PAGE_SIZE });
  } catch (error) { return errorResponse(error); }
}

export const GET = withStudioTelemetry('studio.media', 'GET', 'request', GETHandler);
