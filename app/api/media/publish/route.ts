import { withStudioTelemetry } from '@/lib/telemetry';
import { requireSuperadmin, checkOrigin, readJson, HttpError, json, errorResponse } from '@/lib/server';
import { parseDraftPublication } from '@/lib/draft-publication';
import { humorProjectCaptionUrl } from '@/lib/humor-project';

async function POSTHandler(request: Request) {
  try {
    checkOrigin(request);
    const { client } = await requireSuperadmin();
    let selection;
    try { selection = parseDraftPublication(await readJson(request)); }
    catch (error) { if (error instanceof HttpError) throw error; throw new HttpError(400, error instanceof Error ? error.message : 'Choose a saved caption.'); }
    const { data, error } = await client.rpc('studio_publish_caption_draft', {
      p_draft_id: selection.draftId, p_choice_index: selection.index, p_expected_revision: selection.revision,
    });
    if (error || !data) {
      if (error?.code === '40001') throw new HttpError(409, 'This draft changed or has another published selection. Close this dialog and refresh the drafts before publishing.');
      if (error?.code === 'P0002') throw new HttpError(404, 'This draft is no longer available.');
      if (error?.code === '42501') throw new HttpError(403, 'Superadmin access is required to publish drafts.');
      throw new HttpError(400, 'Could not publish this caption. Check the selected option and draft photo.');
    }
    return json({ id: data, destination: 'humor_project_personal', url: humorProjectCaptionUrl(data, request.url, process.env.HUMOR_PROJECT_URL) });
  } catch (error) { return errorResponse(error); }
}

export const POST = withStudioTelemetry('studio.media.publish', 'POST', 'request', POSTHandler);
