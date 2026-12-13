import { withStudioTelemetry, observeTelemetryError } from '@/lib/telemetry';
import { serviceIdentity } from '@/lib/service-auth';
import { loadModelCatalog, loadModelApiKey } from '@/lib/model-catalog';
import { generateSourceSuggestions, sourceSuggestionsRequest, SourceSuggestionsError } from '@/lib/source-suggestions';
import { errorResponse, json } from '@/lib/server';

export const maxDuration = 60;

async function POSTHandler(request: Request) {
  try {
    const { client, body } = await serviceIdentity(request);
    return json(await generateSourceSuggestions(client, sourceSuggestionsRequest(body), { loadModels: loadModelCatalog, loadKey: loadModelApiKey }));
  } catch (error) {
    observeTelemetryError(error);
    if (error instanceof SourceSuggestionsError) return json({ version: 1, error: error.message }, error.status);
    return errorResponse(error);
  }
}

export const POST = withStudioTelemetry('studio.service.source-suggestions', 'POST', 'ai', POSTHandler);
