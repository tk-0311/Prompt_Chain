import { withStudioTelemetry } from '@/lib/telemetry';
import { requireSuperadmin, checkOrigin, json, errorResponse } from '@/lib/server';
import { readDraftForm, draftPhoto, draftItem, readDraft, draftRpcError } from '@/lib/draft-server';

async function POSTHandler(request: Request) {
  try {
    checkOrigin(request);
    const { client, user } = await requireSuperadmin();
    const { form, fields } = await readDraftForm(request, false);
    const imagePath = await draftPhoto(client, user.id, form);
    const { data, error } = await client.rpc('save_caption_draft', {
      p_image_path: imagePath, p_prompt: fields.prompt, p_model: fields.model,
      p_style: fields.style, p_captions: fields.captions,
    });
    if (error || !data) draftRpcError(error?.code);
    return json({ item: await draftItem(client, await readDraft(client, data)) }, 201);
  } catch (error) { return errorResponse(error); }
}

export const POST = withStudioTelemetry('studio.drafts', 'POST', 'request', POSTHandler);
