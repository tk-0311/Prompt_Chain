import { withStudioTelemetry, observeTelemetryError } from '@/lib/telemetry';
import { serviceIdentity } from '@/lib/service-auth';
import { captionRequest } from '@/lib/caption-request';
import { parseCaptionPromptChain } from '@/lib/chain-contract';
import { loadModelCatalog, loadModelApiKey } from '@/lib/model-catalog';
import { runCaptionChain } from '@/lib/caption-chain-runner';
import { withChainResponseHistory } from '@/lib/chain-responses';
import { ChainFailure, telemetryChainContext } from '@/lib/chain-diagnostics';
import { HttpError, errorResponse, json } from '@/lib/server';
export const maxDuration = 300;
async function POSTHandler(request: Request) {
  try {
    const { client, body } = await serviceIdentity(request);
    let input;
    try { input = captionRequest(body); } catch (error) { throw new HttpError(400, error instanceof Error ? error.message : 'Invalid caption request.'); }
    const configured = await client.rpc('get_prompt_chain_for_surface', { p_surface: input.surface, p_include_disabled: false });
    if (configured.error?.code === '42501') throw new HttpError(403, 'This caption surface requires admin access.');
    const chain = parseCaptionPromptChain(configured.data);
    if (configured.error || !chain) throw new HttpError(503, 'Configure a valid caption chain in Prompt Studio.');
    if (chain.id !== input.chain_id || chain.revision !== input.revision) throw new HttpError(409, 'The caption chain changed. Refresh and try again.');
    if (input.surface === 'humor_project') {
      const allowance = await client.rpc('claim_caption_attempt');
      if (allowance.error) throw new HttpError(503, 'Could not check your caption generation allowance.');
      if (!allowance.data) throw new HttpError(429, 'Your daily caption generation allowance has been reached.');
    }
    const catalog = { models: await loadModelCatalog(client) };
    const result = await withChainResponseHistory(client, catalog, chain, input.surface, capture => runCaptionChain(catalog, chain, input.style, input.image, model => loadModelApiKey(client, model), () => {}, undefined, capture, input.cachedImageDescription, input.sourceContext));
    return json({ version: 1, captions: result.captions, model: result.model, image_description: result.imageDescription, chain_id: chain.id, chain_revision: chain.revision });
  } catch (error) {
    observeTelemetryError(error);
    if (error instanceof ChainFailure) return json({ version: 1, error: error.message, failed_step: telemetryChainContext(error.context), model: error.model, provider_status: error.status }, error.httpStatus);
    return errorResponse(error);
  }
}

export const POST = withStudioTelemetry('studio.service.captions', 'POST', 'ai', POSTHandler);
