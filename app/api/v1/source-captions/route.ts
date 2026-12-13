import { withStudioTelemetry, observeTelemetryError } from '@/lib/telemetry';
import { serviceIdentity } from '@/lib/service-auth';
import { loadModelCatalog, loadModelApiKey } from '@/lib/model-catalog';
import { generateSourceCaptions, sourceCaptionRequest, SourceCaptionError } from '@/lib/source-captions';
import { ChainFailure, telemetryChainContext } from '@/lib/chain-diagnostics';
import { errorResponse, json } from '@/lib/server';

export const maxDuration = 300;

async function POSTHandler(request: Request) {
  try {
    const { client, body } = await serviceIdentity(request);
    const result = await generateSourceCaptions(client, sourceCaptionRequest(body), { loadModels: loadModelCatalog, loadKey: loadModelApiKey });
    return json(result);
  } catch (error) {
    observeTelemetryError(error);
    if (error instanceof SourceCaptionError) return json({ version: 1, error: error.message }, error.status);
    if (error instanceof ChainFailure) return json({ version: 1, error: error.message, failed_step: telemetryChainContext(error.context), model: error.model, provider_status: error.status }, error.httpStatus);
    return errorResponse(error);
  }
}

export const POST = withStudioTelemetry('studio.service.source-captions', 'POST', 'ai', POSTHandler);
