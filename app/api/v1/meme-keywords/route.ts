import { serviceIdentity } from '@/lib/service-auth';
import { loadModelCatalog, loadModelApiKey } from '@/lib/model-catalog';
import { classifyMemeKeywords, memeKeywordRequest, MemeKeywordError } from '@/lib/meme-keywords';
import { errorResponse, json } from '@/lib/server';

export const maxDuration = 60;

export async function POST(request: Request) {
  try {
    const { client, body } = await serviceIdentity(request);
    const keywordIds = await classifyMemeKeywords(client, memeKeywordRequest(body), {
      loadModels: loadModelCatalog, loadKey: loadModelApiKey,
    });
    return json({ version: 1, keyword_ids: keywordIds });
  } catch (error) {
    if (error instanceof MemeKeywordError) return json({ version: 1, error: error.message }, error.status);
    return errorResponse(error);
  }
}
