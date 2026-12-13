import type { SupabaseClient } from '@supabase/supabase-js';
import { captionRequest } from './caption-request';
import { parseCaptionPromptChain, UUID } from './chain-contract';
import { runCaptionChain } from './caption-chain-runner';
import { withChainResponseHistory } from './chain-responses';
import type { AiModel } from './models';
import type { requestCaptionStage } from './caption-provider';

export class SourceCaptionError extends Error {
  constructor(public status: number, message: string) { super(message); }
}

export type SourceCaptionInput = {
  chainId: string;
  revision: number;
  sourceContext: string;
  imageHash: string;
  image?: { mimeType: string; base64: string };
  cachedImageDescription?: string;
};

export function sourceCaptionRequest(body: Record<string, unknown>): SourceCaptionInput {
  if (Object.keys(body).some(key => !['version', 'chain_id', 'revision', 'style', 'image', 'image_hash', 'cached_image_description', 'source_context'].includes(key))
    || body.version !== 1 || body.style !== 'all'
    || typeof body.chain_id !== 'string' || !UUID.test(body.chain_id)
    || !Number.isInteger(body.revision) || Number(body.revision) < 1
    || typeof body.source_context !== 'string' || !body.source_context.trim() || body.source_context.length > 10000) {
    throw new SourceCaptionError(400, 'Choose a saved source chain and provide source context of 1–10,000 characters.');
  }
  try {
    const input = captionRequest({ ...body, surface: 'admin_panel' });
    return { chainId: input.chain_id, revision: input.revision, sourceContext: input.sourceContext!, imageHash: input.imageHash,
      image: input.image, cachedImageDescription: input.cachedImageDescription };
  } catch (error) {
    throw new SourceCaptionError(400, error instanceof Error ? error.message : 'Provide an image or its saved description.');
  }
}

type Dependencies = {
  loadModels: (client: SupabaseClient) => Promise<AiModel[]>;
  loadKey: (client: SupabaseClient, model: AiModel) => Promise<string>;
  request?: typeof requestCaptionStage;
};

// Uses only the verified caller's JWT client. The dedicated admin RPC exposes a
// saved chain without widening direct Studio-table access or normal assignments.
export async function generateSourceCaptions(client: SupabaseClient, input: SourceCaptionInput, dependencies: Dependencies) {
  const access = await client.rpc('is_admin');
  if (access.error) throw new SourceCaptionError(503, 'Could not verify source generation access.');
  if (access.data !== true) throw new SourceCaptionError(403, 'Source generation requires admin access.');
  const configured = await client.rpc('admin_get_source_chain', { p_chain_id: input.chainId });
  if (configured.error?.code === '42501') throw new SourceCaptionError(403, 'Source generation requires admin access.');
  const chain = parseCaptionPromptChain(configured.data);
  if (configured.error || !chain) throw new SourceCaptionError(503, 'Choose an available source caption chain.');
  if (chain.id !== input.chainId || chain.revision !== input.revision) throw new SourceCaptionError(409, 'The source chain changed. Refresh and try again.');
  const allowance = await client.rpc('claim_caption_attempt');
  if (allowance.error) throw new SourceCaptionError(503, 'Could not check the caption generation allowance.');
  if (allowance.data !== true) throw new SourceCaptionError(429, 'Your daily caption generation allowance has been reached.');
  const catalog = { models: await dependencies.loadModels(client) };
  const result = await withChainResponseHistory(client, catalog, chain, 'admin_panel', capture =>
    runCaptionChain(catalog, chain, 'all', input.image, model => dependencies.loadKey(client, model), () => {}, dependencies.request, capture, input.cachedImageDescription, input.sourceContext));
  return { version: 1 as const, captions: result.captions, model: result.model, image_description: result.imageDescription, chain_id: chain.id, chain_revision: chain.revision };
}
