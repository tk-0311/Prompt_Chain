import { withStudioTelemetry } from '@/lib/telemetry';
import { requireSuperadmin, checkOrigin, readJson, HttpError, json, errorResponse } from '@/lib/server';
import { uuidPattern } from '@/lib/domain';
import { draftRevision } from '@/lib/caption-drafts';
import { readDraftForm, draftPhoto, draftItem, readDraft, draftRpcError } from '@/lib/draft-server';

type Context = { params: Promise<{ id: string }> };
async function draftId(context: Context) {
  const { id } = await context.params;
  if (!uuidPattern.test(id)) throw new HttpError(400, 'Choose a saved draft.');
  return id;
}
async function GETHandler(_request: Request, context: Context) {
  try {
    const { client } = await requireSuperadmin();
    return json({ item: await draftItem(client, await readDraft(client, await draftId(context))) });
  } catch (error) { return errorResponse(error); }
}
async function PUTHandler(request: Request, context: Context) {
  try {
    checkOrigin(request);
    const { client, user } = await requireSuperadmin();
    const id = await draftId(context);
    const { form, fields } = await readDraftForm(request, true);
    const current = await readDraft(client, id);
    if (current.edit_revision !== fields.revision) draftRpcError('40001');
    if (current.captions?.length !== fields.captions.length) throw new HttpError(400, 'Keep the existing number of caption options.');
    const imagePath = form.has('image') || form.has('savedImageId') ? await draftPhoto(client, user.id, form) : null;
    const { data, error } = await client.rpc('studio_update_caption_draft', {
      p_draft_id: id, p_expected_revision: fields.revision, p_captions: fields.captions,
      p_style: fields.style, p_prompt: fields.prompt, p_model: fields.model, p_image_path: imagePath,
    });
    if (error || !data) draftRpcError(error?.code);
    return json({ item: await draftItem(client, await readDraft(client, id)) });
  } catch (error) { return errorResponse(error); }
}
async function DELETEHandler(request: Request, context: Context) {
  try {
    checkOrigin(request);
    const { client } = await requireSuperadmin();
    const id = await draftId(context), body: unknown = await readJson(request);
    let revision: number;
    try {
      if (!body || typeof body !== 'object' || Array.isArray(body) || Object.keys(body).some(key => key !== 'revision')) throw new Error('Choose a saved draft.');
      revision = draftRevision((body as { revision?: unknown }).revision);
    } catch (error) { throw new HttpError(400, error instanceof Error ? error.message : 'Invalid draft revision.'); }
    const { data, error } = await client.rpc('studio_delete_caption_draft', { p_draft_id: id, p_expected_revision: revision });
    if (error) draftRpcError(error.code);
    if (!data) throw new HttpError(404, 'This draft is no longer available.');
    return json({ deleted: true });
  } catch (error) { return errorResponse(error); }
}

export const GET = withStudioTelemetry('studio.draft', 'GET', 'request', GETHandler);

export const PUT = withStudioTelemetry('studio.draft', 'PUT', 'request', PUTHandler);

export const DELETE = withStudioTelemetry('studio.draft', 'DELETE', 'request', DELETEHandler);
